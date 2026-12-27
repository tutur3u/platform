import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { EVENT_GROUPS, isEventGroup } from './event-groups';
import { goesOn, isModelStep } from './model-steps';
import { explained } from './reading';
import { EVENTS, type EventKind, type MindEvent } from './types';

const KEPT = 20_000;
/** An entry is written right after its request is counted. */
const COUNTED = 2_000;
/** The most entries of one page, also when its last steps go on. */
const MOST = 600;

interface Entry {
  kind: EventKind;
  count?: number;
  sourceId?: string;
  recordId?: string;
  otherId?: string;
  relationshipId?: string;
  detail?: string;
}

const written = (detail: string) => redactStoredText(detail).slice(0, 500);
/** Which run an entry belongs to. Links from before runs were kept belong to their day. */
export const RUN_KEY = "CASE WHEN e.source_id IS NULL THEN 'day-' || date(e.ts / 1000, 'unixepoch', 'localtime') ELSE e.source_id END";

interface Asked { kind?: string | null; /** One of EVENT_GROUPS. */ show?: string | null; source?: string | null; before?: number; limit?: number }

/** What the request of a model step cost. No entry keeps it, so it is said only when exactly one counted request can be meant. */
export function stepCost(store: Store) {
  const counted = store.db.query(`SELECT cost_nanos / 1e9 AS usd FROM ai_usage
    WHERE ts > ?1 - ${COUNTED} AND ts <= ?1 AND operation = 'process' AND model = ?2 AND error_code IS NULL LIMIT 2`);
  return ({ kind, ts, detail }: { kind: EventKind; ts: number; detail: string | null }): { costUsd?: number | null } => {
    const found = isModelStep(kind) && detail ? counted.all(ts, detail) as { usd: number | null }[] : [];
    return found.length === 1 ? { costUsd: found[0]!.usd } : {};
  };
}

/** Everything the autopilot did, newest last. It keeps ids, so a record's text is never copied here. */
export class Timeline {
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}

  add(entry: Entry) {
    const { lastInsertRowid } = this.store.db.query(`
      INSERT INTO mind_events (ts, kind, count, source_id, record_id, other_id, relationship_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(this.now(), entry.kind, entry.count ?? 1, entry.sourceId ?? null, entry.recordId ?? null, entry.otherId ?? null,
        entry.relationshipId ?? null, entry.detail ? written(entry.detail) : null);
    if (Number(lastInsertRowid) % 500 === 0) {
      this.store.db.query('DELETE FROM mind_events WHERE id <= ?').run(Number(lastInsertRowid) - KEPT);
    }
    return Number(lastInsertRowid);
  }

  /** Takes the name of a file out of what happened in its source, as `add` wrote it. A key saved since then changes what is redacted. */
  forgetFile(sourceId: string, path: string) {
    this.store.db.query('UPDATE mind_events SET detail = NULL WHERE source_id = ? AND detail IN (?, ?)').run(sourceId, written(path), path.slice(0, 500));
  }

  list(options: Asked = {}): MindEvent[] { return this.rows(options).map(({ run: _, ...event }) => event); }

  private rows(options: Asked, byRun = false): (MindEvent & { run: string })[] {
    if (options.kind && !EVENTS.some((kind) => kind === options.kind)) throw new LumenError('invalid_request');
    if (options.show && !isEventGroup(options.show)) throw new LumenError('invalid_request');
    const kinds = isEventGroup(options.show) ? JSON.stringify(EVENT_GROUPS[options.show]) : null;
    const rows = this.store.db.query(`
      SELECT e.*, ${RUN_KEY} AS run, s.id AS live_source, s.name AS source_name, r.status AS link_status FROM mind_events e
      LEFT JOIN mind_sources s ON s.id = e.source_id LEFT JOIN record_relationships r ON r.id = e.relationship_id
      WHERE (? IS NULL OR e.kind = ?) AND (? IS NULL OR e.source_id = ?) AND (? IS NULL OR e.kind IN (SELECT value FROM json_each(?))) AND e.id < ?
        ${byRun ? `AND (e.kind != 'linked' OR e.id IN (SELECT max(e.id) FROM mind_events e WHERE e.kind = 'linked' GROUP BY ${RUN_KEY}))` : ''}
      ORDER BY e.id DESC LIMIT ?`)
      .all(options.kind ?? null, options.kind ?? null, options.source ?? null, options.source ?? null, kinds, kinds,
        options.before ?? Number.MAX_SAFE_INTEGER, Math.min(200, Math.max(1, options.limit ?? 60))) as {
        id: number; ts: number; kind: EventKind; count: number; record_id: string | null; other_id: string | null;
        relationship_id: string | null; detail: string | null; source_name: string | null; live_source: string | null; link_status: string | null; run: string;
      }[];
    const { links } = this.store;
    const cost = stepCost(this.store);
    const summaries = explained(this.store);
    return rows.map((row) => ({
      id: row.id, ts: row.ts, kind: row.kind, count: row.count, source: row.source_name, sourceId: row.live_source,
      record: row.record_id ? links.describe(row.record_id) : null, other: row.other_id ? links.describe(row.other_id) : null,
      relationshipId: row.relationship_id, undoable: row.kind === 'linked' && row.link_status === 'active', detail: row.detail, run: row.run, ...cost(row), ...(row.kind === 'understood' && { summary: summaries(row.id) }),
    }));
  }

  /**
   * The list as Activity shows it. The links of one run are one entry where its newest stood, and `made` tells what is known of the run.
   * It does not end in the middle of steps that are shown as one row, so what that row counts is all of it.
   */
  whole(options: Asked = {}, made: (run: string) => { total: number; undoable: number }): MindEvent[] {
    const events = this.rows(options, true);
    const oldest = new Map(events.map((event) => [event.kind, event]));
    while (events.length && events.length < MOST) {
      const more = this.rows({ ...options, before: events.at(-1)!.id }, true);
      let through = 0;
      more.forEach((event, at) => {
        if (!goesOn(oldest.get(event.kind), event)) return;
        oldest.set(event.kind, event);
        through = at + 1;
      });
      events.push(...more.slice(0, through));
      if (!through || through < more.length) break;
    }
    return events.map(({ run, ...event }) => event.kind === 'linked' ? { ...event, undoable: false, links: { run, ...made(run) } } : event);
  }

  /** What happened per day and kind, for the activity chart. */
  activity(days = 30) {
    return this.store.db.query(`
      SELECT date(ts / 1000, 'unixepoch', 'localtime') AS day, kind, sum(count) AS count FROM mind_events
      WHERE ts > ? GROUP BY day, kind ORDER BY day`).all(this.now() - days * 86_400_000) as { day: string; kind: EventKind; count: number }[];
  }
}
