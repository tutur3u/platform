import type { Store } from '../db/store';
import type { RecordData } from '../domain/fields';
import { finished } from '../guidance/facts';
import { dayOf } from '../ui/lib/dates';
import { PROFILES } from '../mind/types';
import type { Connected } from './types';

const DAY = 86_400_000;
/** Links read for one person at most. */
const LINKS = 5_000;

type Edge = { a: string; b: string; label: string };

/** Every saved link that touches one of these records: made by hand, by a field or by a [[title]]. */
function edges(store: Store, ids: readonly string[]) {
  return store.db.query(`
    SELECT source_id AS a, target_id AS b, label FROM record_relationships
      WHERE status = 'active' AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))
    UNION ALL SELECT source_id, target_id, '' FROM links
      WHERE target_id IS NOT NULL AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))
    LIMIT ${LINKS}`).all(JSON.stringify(ids)) as Edge[];
}

/** For each of these records, the records on the other end of its links. */
export function around(store: Store, ids: readonly string[]) {
  const inside = new Set(ids);
  const found = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const { a, b } of edges(store, ids)) {
    if (a === b) continue;
    if (inside.has(a)) found.get(a)!.add(b);
    if (inside.has(b)) found.get(b)!.add(a);
  }
  return found;
}

/** What the person linked with this record, or wrote as a link in it. A link in someone else's text to it is not among them. */
export const linkedByHand = (store: Store, id: string) => new Set((store.db.query(`
  SELECT CASE source_id WHEN ?1 THEN target_id ELSE source_id END AS id FROM record_relationships WHERE status = 'active' AND ?1 IN (source_id, target_id)
  UNION SELECT target_id FROM links WHERE source_id = ?1 AND target_id IS NOT NULL`).all(id) as { id: string }[]).map((row) => row.id));

/** The first date field of a record that has one filled, and otherwise when it last changed. */
export function recordDate(store: Store, collectionId: string, data: RecordData, updatedAt: number): string | number {
  const field = store.getCollection(collectionId).fields.find((item) => item.type === 'date' && typeof data[item.key] === 'string' && dayOf(String(data[item.key])) !== null);
  return field ? String(data[field.key]) : updatedAt;
}

/**
 * What is linked to a person, the most relevant first: linked in more than one way, linked with other
 * things of theirs, changed lately, and not finished. All of it is counted from saved links.
 */
export function connected(store: Store, roots: readonly string[], now: number): Connected[] {
  const own = new Set(roots);
  const ways = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const { a, b, label } of edges(store, roots)) {
    const other = own.has(a) ? b : a;
    if (own.has(other)) continue;
    ways.set(other, (ways.get(other) ?? 0) + 1);
    if (label && !labels.has(other)) labels.set(other, label);
  }
  const near = around(store, [...ways.keys()]);
  const fields = new Map(store.listCollections().map((item) => [item.id, item.fields]));
  return [...ways].flatMap(([id, count]) => {
    const record = store.links.describe(id);
    if (!record || record.collectionId === PROFILES) return [];
    const { data, updatedAt } = store.getRecord(id);
    const shared = [...near.get(id) ?? []].filter((other) => ways.has(other)).length;
    const recent = 2 / (1 + Math.max(0, now - updatedAt) / (30 * DAY));
    const score = Math.min(count, 3) + Math.min(shared, 6) / 2 + recent - (finished(fields.get(record.collectionId) ?? [], data) ? 2 : 0);
    return [{ score, updatedAt, record, label: labels.get(id) ?? '', date: recordDate(store, record.collectionId, data, updatedAt) }];
  }).sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt || (a.record.id < b.record.id ? -1 : 1))
    .map(({ record, label, date }) => ({ record, label, date }));
}
