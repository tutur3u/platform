import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { archiveResponse } from '../data/archive';
import { archiveJson } from '../data/research-export';
import type { AuditStore } from '../audit/store';
import type { RawStore } from '../data/raw-store';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import { RETENTION_CATEGORIES, type RetentionCategory, type RetentionChoice, type RetentionPreview } from './retention-types';

const DAY = 86_400_000;
const PLAN_TTL = 10 * 60_000;
const ANALYTICS_BYTES = 'length(provider) + length(model) + length(operation) + length(dataset_id) + length(lens_id) + 64';
const MEDIA_UNLINKED = `i.kind = 'media' AND NOT EXISTS (SELECT 1 FROM record_versions v WHERE v.raw_id = i.id)
  AND NOT EXISTS (SELECT 1 FROM raw_reviews r WHERE r.raw_id = i.id)`;
const DEFAULTS: Record<RetentionCategory, RetentionChoice> = {
  logs: 90, usage: 'forever', analytics: 'forever', audit: 'forever', versions: 'forever',
  snapshots: 'forever', chat: 'forever', media: 'forever',
};
const TABLES = {
  usage: { table: 'ai_usage', date: 'ts', bytes: 'length(model) + length(provider) + 72' },
  analytics: { table: 'insight_daily', date: 'ts', bytes: '104' },
  audit: { table: 'audit_events', date: 'ts', bytes: 'length(action) + coalesce(length(entity), 0) + 158' },
  versions: { table: 'record_versions', date: 'ts', bytes: "length(CAST(data AS BLOB)) + coalesce(length(CAST(fields AS BLOB)), 0) + 96",
    protect: 'id NOT IN (SELECT max(id) FROM record_versions GROUP BY record_id)' },
  snapshots: { table: 'dataset_snapshots', date: 'ts', bytes: 'length(CAST(body AS BLOB))' },
  chat: { table: 'chat_threads', date: 'updated_at', bytes: `length(title) + coalesce((
    SELECT sum(length(CAST(question AS BLOB)) + length(CAST(answer AS BLOB)) + length(sources))
    FROM chat_turns turn WHERE turn.thread_id = chat_threads.id), 0)` },
};

type Stat = { count: number; bytes: number; last: string | number | null };
type Plan = RetentionPreview & { last: Stat['last']; expires: number };

export class RetentionService {
  private readonly plans = new Map<string, Plan>();
  private readonly db;

  constructor(private readonly store: Store, private readonly logger: Logger, private readonly audit: AuditStore, private readonly raw: RawStore) {
    this.db = store.db;
  }

  private setting(category: RetentionCategory, forever: boolean): RetentionChoice {
    if (forever) return 'forever';
    const value = this.store.getSetting(`retention.${category}`);
    if (value === 'forever') return value;
    const days = Number(value);
    return days === 7 || days === 30 || days === 90 || days === 365 ? days : DEFAULTS[category];
  }

  list() {
    const forever = this.store.getSetting('retention.everything') === 'true';
    return RETENTION_CATEGORIES.map((category) => {
      const total = this.stats(category, Number.MAX_SAFE_INTEGER, true);
      const recent = this.stats(category, Date.now() - 30 * DAY, true);
      const keep = this.setting(category, forever);
      const eligible = keep === 'forever' ? 0 : this.stats(category, Date.now() - keep * DAY, false).count;
      return { category, keep, master: forever, bytes: total.bytes, total: total.count, monthlyBytes: total.bytes - recent.bytes, eligible };
    });
  }

  keepForever(enabled = true) {
    if (enabled) this.plans.clear();
    this.store.setSetting('retention.everything', enabled ? 'true' : null);
    return this.list();
  }

  preview(category: RetentionCategory, keep: RetentionChoice): RetentionPreview {
    if (this.store.getSetting('retention.everything') === 'true') throw new LumenError('retention_changed', 409);
    const now = Date.now();
    const previous = this.setting(category, false);
    const cutoff = keep === 'forever' || (previous !== 'forever' && keep > previous) ? null : now - keep * DAY;
    const candidates = cutoff === null ? { count: 0, bytes: 0, last: null } : this.stats(category, cutoff, false);
    const token = randomUUID();
    for (const [key, plan] of this.plans) if (plan.expires < now) this.plans.delete(key);
    if (this.plans.size >= 50) this.plans.delete(this.plans.keys().next().value!);
    const plan = { token, cutoff, category, keep, remove: candidates.count, bytes: candidates.bytes };
    this.plans.set(token, { ...plan, last: candidates.last, expires: now + PLAN_TTL });
    return plan;
  }

  private get(token: string) {
    const plan = this.plans.get(token);
    if (!plan || Date.now() > plan.expires) throw new LumenError('retention_expired', 409);
    return plan;
  }

  export(token: string) {
    const { cutoff, category } = this.get(token);
    if (cutoff === null) return { category, cutoff, records: [] };
    if (category === 'logs') return { category, cutoff, records: Array.from(this.logger.entries()).filter((row) => row.ts < cutoff) };
    if (category === 'audit') return {
      category, cutoff, checkpoint: this.audit.checkpoint(), records: this.audit.list({ before: cutoff - 1 }, 100_000),
    };
    if (category === 'media') return { category, cutoff, records: this.mediaBefore(cutoff) };
    if (category === 'analytics') return {
      category, cutoff, records: this.db.query('SELECT * FROM insight_daily WHERE ts < ?').all(cutoff),
      usage: this.db.query('SELECT * FROM usage_daily WHERE ts < ?').all(cutoff),
    };
    if (category === 'chat') {
      const rows = this.db.query(`
        SELECT t.*, (SELECT json_group_array(json_object('question', x.question, 'answer', x.answer, 'reference', x.sources))
          FROM chat_turns x WHERE x.thread_id = t.id ORDER BY x.seq) AS messages
        FROM chat_threads t WHERE t.updated_at < ?`).all(cutoff);
      return { category, cutoff, records: rows };
    }
    const table = TABLES[category];
    const protect = 'protect' in table ? ` AND ${table.protect}` : '';
    return { category, cutoff, records: this.db.query(`SELECT * FROM ${table.table} WHERE ${table.date} < ?${protect}`).all(cutoff) };
  }

  mediaArchive(token: string) {
    const plan = this.get(token);
    if (plan.category !== 'media' || plan.cutoff === null) throw new LumenError('invalid_request');
    const records = this.mediaBefore(plan.cutoff);
    const files = [...new Set(records.map((item) => item.hash))].map((hash) => ({
      name: `media/${hash}`, content: Bun.file(this.raw.path(hash)),
    }));
    return archiveResponse('lumen-retention-media.tar', [
      archiveJson('media.json', { cutoff: plan.cutoff, records: records.map((item) => ({ ...item, path: `media/${item.hash}` })) }),
      ...files,
    ]);
  }

  private mediaBefore(cutoff: number) {
    return this.db.query(`SELECT i.id, i.title, i.mime, i.hash, i.ts, b.bytes
      FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash WHERE ${MEDIA_UNLINKED} AND i.ts < ?`)
      .all(cutoff) as { id: string; title: string; mime: string; hash: string; ts: number; bytes: number }[];
  }

  confirm(token: string) {
    if (this.store.getSetting('retention.everything') === 'true') throw new LumenError('retention_changed', 409);
    const plan = this.get(token);
    const { cutoff, category, keep, remove, last } = plan;
    let removed = 0;
    if (cutoff !== null) {
      const latest = this.stats(category, cutoff, false);
      if (latest.count !== remove || latest.last !== last) throw new LumenError('retention_changed', 409);
      removed = this.remove(category, cutoff);
    }
    this.store.setSetting(`retention.${category}`, String(keep));
    this.plans.delete(token);
    return { removed, settings: this.list() };
  }

  compact() {
    const before = this.db.query('PRAGMA freelist_count').get() as { freelist_count: number };
    this.db.run('VACUUM');
    return { pagesReclaimed: before.freelist_count };
  }

  private stats(category: RetentionCategory, cutoff: number, includeProtected: boolean): Stat {
    if (category === 'logs') return this.logger.retention(cutoff);
    if (category === 'media') {
      const condition = includeProtected ? "i.kind = 'media'" : MEDIA_UNLINKED;
      return this.db.query(`SELECT count(*) AS count, coalesce(sum(b.bytes), 0) AS bytes, max(i.rowid) AS last
        FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash WHERE ${condition} AND i.ts < ?`).get(cutoff) as Stat;
    }
    if (category === 'analytics') {
      const stats = (table: 'insight_daily' | 'usage_daily', bytes: string) => this.db.query(
        `SELECT count(*) AS count, coalesce(sum(${bytes}), 0) AS bytes, max(rowid) AS last FROM ${table} WHERE ts < ?`
      ).get(cutoff) as Stat;
      const snapshots = stats('insight_daily', '104');
      const usage = stats('usage_daily', ANALYTICS_BYTES);
      return { count: snapshots.count + usage.count, bytes: snapshots.bytes + usage.bytes, last: `${snapshots.last}:${usage.last}` };
    }
    const config = TABLES[category];
    const protect = !includeProtected && 'protect' in config ? ` AND ${config.protect}` : '';
    return this.db.query(`SELECT count(*) AS count, coalesce(sum(${config.bytes}), 0) AS bytes, max(rowid) AS last
      FROM ${config.table} WHERE ${config.date} < ?${protect}`).get(cutoff) as Stat;
  }

  private remove(category: RetentionCategory, cutoff: number) {
    if (category === 'logs') return this.logger.deleteBefore(cutoff);
    if (category === 'audit') return this.audit.prune(cutoff);
    if (category === 'media') {
      const { removed, unlinked } = this.db.transaction(() => {
        const candidates = this.db.query(`SELECT i.id, i.hash FROM raw_inputs i WHERE ${MEDIA_UNLINKED} AND i.ts < ?`).all(cutoff) as { id: string; hash: string }[];
        const unlinked = new Set<string>();
        for (const row of candidates) {
          this.db.query('DELETE FROM raw_inputs WHERE id = ?').run(row.id);
          const deleted = this.db.query('DELETE FROM raw_blobs WHERE hash = ? AND NOT EXISTS (SELECT 1 FROM raw_inputs WHERE hash = ?)').run(row.hash, row.hash);
          if (deleted.changes) unlinked.add(row.hash);
        }
        return { removed: candidates.length, unlinked };
      })();
      for (const hash of unlinked) rmSync(this.raw.path(hash), { force: true });
      return removed;
    }
    if (category === 'analytics') {
      return this.db.transaction(() => this.db.query('DELETE FROM insight_daily WHERE ts < ?').run(cutoff).changes
        + this.db.query('DELETE FROM usage_daily WHERE ts < ?').run(cutoff).changes)();
    }
    const config = TABLES[category];
    const protect = 'protect' in config ? ` AND ${config.protect}` : '';
    return this.db.query(`DELETE FROM ${config.table} WHERE ${config.date} < ?${protect}`).run(cutoff).changes;
  }
}
