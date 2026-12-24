import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { archiveResponse } from '../data/archive';
import { unnamedFiles } from '../data/named-files';
import { archiveJson } from '../data/research-export';
import type { AuditStore } from '../audit/store';
import { archivedChats, forgetArchived } from '../chat/archived';
import { passOnChats } from '../chat/kin';
import { forgetLinked } from '../chat/linked-choice';
import { forgetRepeatAnswers } from '../chat/repeat-answers';
import type { RawStore } from '../data/raw-store';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { forgetChatFacts } from '../facts/sources';
import type { Logger } from '../logs/logger';
import { PlanReceipts } from '../plan-card/receipts';
import { redactStoredText } from '../secrets/redact';
import { RETENTION_CATEGORIES, type RetentionCategory, type RetentionChoice, type RetentionPreview } from './retention-types';

const DAY = 86_400_000;
const PLAN_TTL = 10 * 60_000;
const ANALYTICS_BYTES = 'length(provider) + length(model) + length(operation) + length(dataset_id) + length(lens_id) + 64';
/** Pictures and sound that no record came from, that wait for no review, and that were uploaded and last added again before a time. */
const MEDIA_OLD = `i.kind = 'media' AND i.ts < ?1 AND b.created_at < ?1
  AND i.id NOT IN (SELECT raw_id FROM record_versions WHERE raw_id IS NOT NULL) AND i.id NOT IN (SELECT raw_id FROM raw_reviews)`;
const DEFAULTS: Record<RetentionCategory, RetentionChoice> = {
  logs: 90, usage: 'forever', analytics: 'forever', audit: 'forever', versions: 'forever',
  snapshots: 'forever', chat: 'forever', media: 'forever',
};
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id).join(' ');
/** A chat no answer is being written in. */
const IDLE = 'id NOT IN (SELECT value FROM json_each(?))';
const TABLES = {
  usage: { table: 'ai_usage', date: 'ts', bytes: 'length(model) + length(provider) + 72' },
  analytics: { table: 'insight_daily', date: 'ts', bytes: '104' },
  audit: { table: 'audit_events', date: 'ts', bytes: 'length(action) + coalesce(length(entity), 0) + 158' },
  versions: { table: 'record_versions', date: 'ts', bytes: "length(CAST(data AS BLOB)) + coalesce(length(CAST(fields AS BLOB)), 0) + 96",
    // The last deletion of a moved record names a version of the one that took its place. Deleting for good finds both by it.
    protect: `id NOT IN (SELECT max(id) FROM record_versions GROUP BY record_id) AND id NOT IN (
      SELECT p.id FROM record_versions v JOIN record_versions p ON p.id = v.base_version AND p.record_id != v.record_id
      WHERE v.deleted = 1 AND v.id IN (SELECT max(id) FROM record_versions GROUP BY record_id))` },
  snapshots: { table: 'dataset_snapshots', date: 'ts', bytes: 'length(CAST(body AS BLOB))' },
  chat: { table: 'chat_threads', date: 'updated_at', bytes: `length(title) + coalesce((
    SELECT sum(length(CAST(question AS BLOB)) + length(CAST(answer AS BLOB)) + length(sources))
    FROM chat_turns turn WHERE turn.thread_id = chat_threads.id), 0)` },
};

type Stat = { count: number; bytes: number; last: string | number | null };
type Plan = RetentionPreview & { last: Stat['last']; expires: number; /** The ids of the chats in `marked`. */ named: string; /** The ids of all chats in `remove`. */ counted: string };

export class RetentionService {
  private readonly plans = new Map<string, Plan>();
  private readonly db;

  /** `answering` names the chats an answer is being written in. They stay, however old: the answer makes them new. */
  constructor(private readonly store: Store, private readonly logger: Logger, private readonly audit: AuditStore, private readonly raw: RawStore, private readonly answering: () => string[] = () => []) {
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
    const marked = category === 'chat' && cutoff !== null ? this.markedChats(cutoff) : [];
    // Undo of a saved plan reads the older versions.
    const undo = category === 'versions' && cutoff !== null ? new PlanReceipts(this.store).ending(`${TABLES.versions.date} < ?1 AND ${TABLES.versions.protect}`, cutoff) : 0;
    const plan = { token, cutoff, category, keep, remove: candidates.count, bytes: candidates.bytes, ...(marked.length > 0 && { marked: marked.map(({ title }) => title) }), ...(undo && { undo }) };
    this.plans.set(token, { ...plan, last: candidates.last, named: ids(marked), counted: category === 'chat' && cutoff !== null ? this.oldChats(cutoff) : '', expires: now + PLAN_TTL });
    return plan;
  }

  private get(token: string) {
    const plan = this.plans.get(token);
    if (!plan || Date.now() > plan.expires) throw new LumenError('retention_expired', 409);
    return plan;
  }

  export(token: string) {
    const { cutoff, category, counted } = this.get(token);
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
      // The copy holds exactly the chats that were counted, which are the ones that go.
      if (this.oldChats(cutoff) !== counted) throw new LumenError('retention_changed', 409);
      const rows = this.db.query(`
        SELECT t.*, (SELECT json_group_array(json_object('question', x.question, 'answer', x.answer, 'reference', x.sources))
          FROM chat_turns x WHERE x.thread_id = t.id ORDER BY x.seq) AS messages
        FROM chat_threads t WHERE t.updated_at < ? AND ${IDLE}`).all(cutoff, JSON.stringify(this.answering()));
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

  /** Old media that no saved text shows as a file. The texts are read once, however many files there are. */
  private mediaBefore(cutoff: number) {
    const old = this.db.query(`SELECT i.id, i.title, i.mime, i.hash, i.ts, b.bytes
      FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash WHERE ${MEDIA_OLD} ORDER BY i.rowid`)
      .all(cutoff) as { id: string; title: string; mime: string; hash: string; ts: number; bytes: number }[];
    const unused = unnamedFiles(old.map((item) => item.id), () =>
      this.db.query("SELECT data FROM record_versions WHERE instr(data, 'file')").iterate() as Iterable<{ data: string }>);
    return old.filter((item) => unused.has(item.id));
  }

  /** Which chats a clean-up would delete now. While an answer ends in one and begins in another, their number stays the same. */
  private oldChats(cutoff: number) {
    return ids(this.db.query(`SELECT id FROM chat_threads WHERE updated_at < ? AND ${IDLE} ORDER BY id`).all(cutoff, JSON.stringify(this.answering())) as { id: string }[]);
  }

  /** A pin, a name or a place in the archive shows that a chat matters to somebody, and is no use that would make it recent. Without a name a chat is called by its first question. */
  private markedChats(cutoff: number) {
    const old = this.db.query(`SELECT t.id, t.title, t.pinned, t.updated_at AS at, (SELECT question FROM chat_turns c WHERE c.thread_id = t.id AND c.receipt_for IS NULL ORDER BY c.seq LIMIT 1) AS question
      FROM chat_threads t WHERE t.updated_at < ? AND ${IDLE} ORDER BY t.updated_at DESC, t.id`).all(cutoff, JSON.stringify(this.answering())) as { id: string; title: string; pinned: number; at: number; question: string | null }[];
    const archived = archivedChats(this.store);
    return old.filter(({ id, title, pinned, at, question }) => {
      const first = redactStoredText((question ?? '').slice(0, 72)).trim();
      // A chat started from another one has a number behind its name.
      return pinned || archived.get(id) === at || (title && title.trim() !== first && title.replace(/ \(\d{1,3}\)$/, '').trim() !== first);
    });
  }

  confirm(token: string) {
    if (this.store.getSetting('retention.everything') === 'true') throw new LumenError('retention_changed', 409);
    const plan = this.get(token);
    const { cutoff, category, keep, remove, last, named, counted } = plan;
    let removed = 0;
    if (cutoff !== null) {
      const latest = this.stats(category, cutoff, false);
      // One that was pinned, renamed or archived since was not named.
      if (latest.count !== remove || latest.last !== last || (category === 'chat' && (this.oldChats(cutoff) !== counted || ids(this.markedChats(cutoff)) !== named))) throw new LumenError('retention_changed', 409);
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
      if (!includeProtected) {
        const old = this.mediaBefore(cutoff);
        return { count: old.length, bytes: old.reduce((sum, item) => sum + item.bytes, 0), last: old.at(-1)?.id ?? null };
      }
      return this.db.query(`SELECT count(*) AS count, coalesce(sum(b.bytes), 0) AS bytes, max(i.rowid) AS last
        FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash WHERE i.kind = 'media' AND i.ts < ?`).get(cutoff) as Stat;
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
    const idle = !includeProtected && category === 'chat';
    const protect = idle ? ` AND ${IDLE}` : !includeProtected && 'protect' in config ? ` AND ${config.protect}` : '';
    return this.db.query(`SELECT count(*) AS count, coalesce(sum(${config.bytes}), 0) AS bytes, max(rowid) AS last
      FROM ${config.table} WHERE ${config.date} < ?${protect}`).get(cutoff, ...(idle ? [JSON.stringify(this.answering())] : [])) as Stat;
  }

  private remove(category: RetentionCategory, cutoff: number) {
    if (category === 'logs') return this.logger.deleteBefore(cutoff);
    if (category === 'audit') return this.audit.prune(cutoff);
    if (category === 'media') {
      const { removed, unlinked } = this.db.transaction(() => {
        const candidates = this.mediaBefore(cutoff);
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
    if (category === 'chat') {
      // The same as when one chat is deleted by hand: what was quoted from it goes along.
      return this.db.transaction(() => {
        const old = this.db.query(`SELECT id FROM chat_threads WHERE updated_at < ? AND ${IDLE}`).all(cutoff, JSON.stringify(this.answering())) as { id: string }[];
        const settle = passOnChats(this.db, old.map(({ id }) => id));
        for (const { id } of old) forgetChatFacts(this.db, id);
        const { changes } = this.db.query('DELETE FROM chat_threads WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(old.map(({ id }) => id)));
        settle();
        if (old.length) { forgetRepeatAnswers(this.store); forgetArchived(this.store); forgetLinked(this.store); }
        return changes;
      }).immediate();
    }
    const config = TABLES[category];
    const protect = 'protect' in config ? ` AND ${config.protect}` : '';
    return this.db.query(`DELETE FROM ${config.table} WHERE ${config.date} < ?${protect}`).run(cutoff).changes;
  }
}
