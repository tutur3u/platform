import type { Store } from '../db/store';
import { whileUnchanged } from './unchanged';

/** Every live record with its collection. `counted` leaves out samples and records of a deleted collection. */
const liveRecords = (store: Store) => whileUnchanged(store, 'live', () => new Map((store.db.query(`
  SELECT r.id, r.collection_id AS collectionId, r.synthetic = 0 AND c.id IS NOT NULL AS counted
  FROM records r LEFT JOIN collections c ON c.id = r.collection_id AND c.deleted = 0 WHERE r.deleted = 0`)
  .all() as { id: string; collectionId: string; counted: number }[]).map(({ id, ...row }) => [id, row])));

/** Every link, whichever way it was made. Two records linked in one direction count once. */
const edges = (store: Store) => whileUnchanged(store, 'edges', () => store.db.query(`
  SELECT source_id AS a, target_id AS b FROM links WHERE target_id IS NOT NULL
  UNION SELECT source_id, target_id FROM record_relationships WHERE status = 'active'`).all() as { a: string; b: string }[]);

/** Records with a link, made in any way, to another record that still exists. */
export const connectedIds = (store: Store): ReadonlySet<string> => whileUnchanged(store, 'connected', () => {
  const live = liveRecords(store);
  return new Set(edges(store).flatMap(({ a, b }) => a !== b && live.has(a) && live.has(b) ? [a, b] : []));
});

/** How many records there are, how many links join them, and how many have a link. */
export const linkTotals = (store: Store) => whileUnchanged(store, 'totals', () => {
  const live = liveRecords(store);
  const counted = (id: string) => Boolean(live.get(id)?.counted);
  const linked = new Set<string>();
  let links = 0;
  let records = 0;
  for (const { a, b } of edges(store)) {
    const [from, to] = [counted(a), counted(b)];
    if (from) linked.add(a);
    if (to) linked.add(b);
    if (from && to) links += 1;
  }
  for (const row of live.values()) if (row.counted) records += 1;
  return { records, links, linked: linked.size };
});

/** How many links these records have to any other, counted as above, and how many of them have one. */
export function linksOf(store: Store, ids: ReadonlySet<string>) {
  const live = liveRecords(store);
  const linked = new Set<string>();
  let links = 0;
  /** Links between two of them, and each record outside with its links to them. */
  let among = 0;
  const others = new Map<string, number>();
  for (const { a, b } of edges(store)) {
    if (a === b || !(ids.has(a) || ids.has(b)) || !live.has(a) || !live.has(b)) continue;
    links += 1;
    if (ids.has(a) && ids.has(b)) among += 1;
    for (const id of [a, b]) {
      if (ids.has(id)) linked.add(id);
      else others.set(id, (others.get(id) ?? 0) + 1);
    }
  }
  return { links, records: linked.size, among, others };
}

/** The records with the most links to others, the most first. */
export function mostLinked(store: Store, count: number) {
  const live = liveRecords(store);
  const links = new Map<string, number>();
  for (const { a, b } of edges(store)) if (a !== b && live.get(a)?.counted && live.get(b)?.counted) for (const id of [a, b]) links.set(id, (links.get(id) ?? 0) + 1);
  return [...links].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, count).map(([id]) => id);
}

/** How many links join each pair of collections, the most first. */
export const flows = (store: Store) => whileUnchanged(store, 'flows', () => {
  const live = liveRecords(store);
  const found = new Map<string, { source: string; target: string; count: number }>();
  for (const { a, b } of edges(store)) {
    const from = live.get(a)?.collectionId;
    const to = live.get(b)?.collectionId;
    if (!from || !to) continue;
    const [source, target] = from < to ? [from, to] : [to, from];
    const flow = found.get(`${source} ${target}`);
    if (flow) flow.count += 1;
    else found.set(`${source} ${target}`, { source, target, count: 1 });
  }
  return [...found.values()].sort((x, y) => y.count - x.count || (`${x.source} ${x.target}` < `${y.source} ${y.target}` ? -1 : 1)).slice(0, 60);
});
