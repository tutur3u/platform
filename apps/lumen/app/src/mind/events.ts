import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { EVENTS, type EventKind, type MindEvent } from './types';

const KEPT = 20_000;

interface Entry {
  kind: EventKind;
  count?: number;
  sourceId?: string;
  recordId?: string;
  otherId?: string;
  relationshipId?: string;
  detail?: string;
}

/** Everything the autopilot did, newest last. It keeps ids, so a record's text is never copied here. */
export class Timeline {
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}

  add(entry: Entry) {
    const { lastInsertRowid } = this.store.db.query(`
      INSERT INTO mind_events (ts, kind, count, source_id, record_id, other_id, relationship_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(this.now(), entry.kind, entry.count ?? 1, entry.sourceId ?? null, entry.recordId ?? null, entry.otherId ?? null,
        entry.relationshipId ?? null, entry.detail ? redactStoredText(entry.detail).slice(0, 500) : null);
    if (Number(lastInsertRowid) % 500 === 0) {
      this.store.db.query('DELETE FROM mind_events WHERE id <= ?').run(Number(lastInsertRowid) - KEPT);
    }
  }

  list(options: { kind?: string | null; source?: string | null; before?: number; limit?: number } = {}): MindEvent[] {
    if (options.kind && !EVENTS.some((kind) => kind === options.kind)) throw new LumenError('invalid_request');
    const rows = this.store.db.query(`
      SELECT e.*, s.id AS live_source, s.name AS source_name, r.status AS link_status FROM mind_events e
      LEFT JOIN mind_sources s ON s.id = e.source_id LEFT JOIN record_relationships r ON r.id = e.relationship_id
      WHERE (? IS NULL OR e.kind = ?) AND (? IS NULL OR e.source_id = ?) AND e.id < ? ORDER BY e.id DESC LIMIT ?`)
      .all(options.kind ?? null, options.kind ?? null, options.source ?? null, options.source ?? null,
        options.before ?? Number.MAX_SAFE_INTEGER, Math.min(200, Math.max(1, options.limit ?? 60))) as {
        id: number; ts: number; kind: EventKind; count: number; record_id: string | null; other_id: string | null;
        relationship_id: string | null; detail: string | null; source_name: string | null; live_source: string | null; link_status: string | null;
      }[];
    const { links } = this.store;
    return rows.map((row) => ({
      id: row.id, ts: row.ts, kind: row.kind, count: row.count, source: row.source_name, sourceId: row.live_source,
      record: row.record_id ? links.describe(row.record_id) : null, other: row.other_id ? links.describe(row.other_id) : null,
      relationshipId: row.relationship_id, undoable: row.kind === 'linked' && row.link_status === 'active', detail: row.detail,
    }));
  }

  /** What happened per day and kind, for the activity chart. */
  activity(days = 30) {
    return this.store.db.query(`
      SELECT date(ts / 1000, 'unixepoch', 'localtime') AS day, kind, sum(count) AS count FROM mind_events
      WHERE ts > ? GROUP BY day, kind ORDER BY day`).all(this.now() - days * 86_400_000) as { day: string; kind: EventKind; count: number }[];
  }
}
