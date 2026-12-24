import { type Span, within } from '../db/links';
import type { Store } from '../db/store';

/**
 * The span of the versions the undo wrote, and `links` that of the entries in the history of links. They name its records and
 * their links. `left` is how many the undo has not come to yet, and `own` the versions that putting back wrote. `leaving` is
 * there when the source is being disconnected, and says how many went for that.
 */
export interface Saved extends Span { at: number; links: Span; deleted: number; paused: boolean; begun?: boolean; left?: number; own?: Span; leaving?: number }

export const setting = (id: string) => `mind.undo.${id}`;
export const saved = (store: Store, id: string) => JSON.parse(store.getSetting(setting(id)) ?? 'null') as Saved | null;
export const save = (store: Store, id: string, value: Saved) => store.setSetting(setting(id), JSON.stringify(value));
export const isUndone = (store: Store, id: string) => store.getSetting(setting(id)) !== null;
/** How many records went so far because the source is being disconnected, or null when it is not. */
export const leavingWith = (store: Store, id: string) => saved(store, id)?.leaving ?? null;

/** The span with what the next step wrote. */
export function longer(span: Span, from: number, to: number): Span {
  if (to < from) return span;
  if (!span.to) return { from, to };
  const parts = (span.parts ?? [[span.from, span.to]]).map(([first, last]): [number, number] => [first, last]);
  const last = parts.at(-1)!;
  if (from === last[1] + 1) last[1] = to; else parts.push([from, to]);
  return { from: span.from, to, ...(parts.length > 1 && { parts }) };
}

export interface Away { id: string; /** The deletion. */ version: number; /** The version before it. */ before: number | null }

/** Records the undo deleted that are still deleted by it. */
export function away(store: Store, undo: Saved) {
  return (store.db.query(`SELECT v.record_id AS id, v.id AS version,
      (SELECT CASE WHEN p.deleted = 0 THEN p.id END FROM record_versions p WHERE p.record_id = v.record_id AND p.id < v.id ORDER BY p.id DESC LIMIT 1) AS before
    FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 1
    WHERE v.id BETWEEN ? AND ? AND v.deleted = 1 AND v.id = (SELECT max(id) FROM record_versions WHERE record_id = v.record_id) ORDER BY v.id`)
    .all(undo.from, undo.to) as Away[]).filter((row) => within(undo, row.version));
}

/** Records the undo deleted that are here again. */
export const returned = (store: Store, undo: Saved) => [...new Set((store.db.query(`SELECT v.record_id AS id, v.id AS version FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 0
  WHERE v.id BETWEEN ? AND ? AND v.deleted = 1`).all(undo.from, undo.to) as { id: string; version: number }[]).filter((row) => within(undo, row.version)).map((row) => row.id))];

/**
 * Those of these records that somebody brought back by hand since the import was undone. They want them, so they stay, like
 * one that was edited. Without a note of what putting back wrote, nobody can tell, and they stay too.
 */
export function broughtBack(store: Store, id: string, records: readonly string[]) {
  const undo = saved(store, id);
  if (!undo) return [];
  return (store.db.query(`SELECT v.record_id AS id, v.id AS version FROM json_each(?) r CROSS JOIN record_versions v ON v.record_id = r.value WHERE v.kind = 'restore' AND v.id > ?`)
    .all(JSON.stringify(records), undo.from) as { id: string; version: number }[]).filter((row) => !undo.own || !within(undo.own, row.version)).map((row) => row.id);
}
