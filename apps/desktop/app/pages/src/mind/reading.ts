import type { Store } from '../db/store';
import { finished, localDay, unfinished } from '../guidance/facts';
import type { RecordData } from '../domain/fields';
import { dueField } from '../ui/lib/due-field';
import { readBrief, saveBrief, savedBrief } from './brief';
import { mostLinked } from './connections';
import { openWork } from './open-work';
import type { Brief, SummaryRow } from './types';

/** Everything that changed up to this time was read. */
const CURSOR = 'mind.ai.cursor';
const READING = 'mind.ai.reading';
const ROWS = 'mind.ai.rows';
/** Rows whose reason is kept. */
const KEPT_ROWS = 60;
/** Someone who deletes one record for good often deletes more. The new picture waits this long for the last of them. */
const QUIET = 2 * 60_000;
/** Open records without a day that are looked at for a selection. */
const LOOKED = 200;

export type Why = SummaryRow['why'];
type Step = NonNullable<SummaryRow['steps']>[number];

/** How far a model is with reading, and what the next picture has to know. Ids, times and amounts only, but for the draft. */
interface Reading {
  /** Records read before older ones were, each with the time of its change that was read. */
  ahead: Record<string, number>;
  /** The picture goes on out of sight in here while many records are read. */
  draft?: Brief;
  /** Why the last picture is gone, and which records its points led to. */
  why?: Extract<Why, 'deleted' | 'forgotten'>;
  about?: string[];
  /** Not before this time. */
  wait?: number;
  /** When a model was last asked. */
  last?: number;
  /** When the picture that is shown was begun. What changed later is news. */
  since?: number;
  /** What was read out of sight since that picture. */
  steps?: Step[];
}

export function readReading(store: Store): Reading {
  try {
    const saved = JSON.parse(store.getSetting(READING) ?? 'null') as Reading | null;
    if (saved && typeof saved.ahead === 'object' && saved.ahead) return saved;
  } catch { /* Damaged: a few records are read once more. */ }
  return { ahead: {} };
}
const save = (store: Store, reading: Reading) => store.setSetting(READING, JSON.stringify(reading));
export const change = (store: Store, part: Partial<Reading>) => save(store, { ...readReading(store), ...part });

const cursorOf = (store: Store) => Number(store.getSetting(CURSOR) ?? 0);
const LIVE = 'deleted = 0 AND synthetic = 0';

/** Records that changed and were not read since, the oldest change first. */
export function unread(store: Store) {
  const { ahead } = readReading(store);
  return (store.db.query(`SELECT id, updated_at AS at FROM records WHERE ${LIVE} AND updated_at > ? ORDER BY updated_at, id`).all(cursorOf(store)) as { id: string; at: number }[])
    .filter(({ id, at }) => ahead[id] !== at);
}

/** How many those are, without going through them. */
export function countUnread(store: Store) {
  const { n } = store.db.query(`SELECT count(*) AS n FROM records WHERE ${LIVE} AND updated_at > ?`).get(cursorOf(store)) as { n: number };
  const { read } = store.db.query(`SELECT count(*) AS read FROM json_each(?) a JOIN records r ON r.id = a.key AND r.updated_at = a.value WHERE r.${LIVE.replace('AND ', 'AND r.')} AND r.updated_at > ?`)
    .get(JSON.stringify(readReading(store).ahead), cursorOf(store)) as { read: number };
  return n - read;
}
export const countLive = (store: Store) => (store.db.query(`SELECT count(*) AS n FROM records WHERE ${LIVE}`).get() as { n: number }).n;

/** Whether this change of a record was read. */
export function wasRead(store: Store) {
  const [cursor, { ahead }] = [cursorOf(store), readReading(store)];
  return ({ id, updated_at: at }: { id: string; updated_at: number }) => at <= cursor || ahead[id] === at;
}

/** Marks records as read. The place that was reached moves on only as far as nothing before it is left out. */
export function markRead(store: Store, rows: { id: string; updated_at: number }[]) {
  const ahead = { ...readReading(store).ahead, ...Object.fromEntries(rows.map(({ id, updated_at }) => [id, updated_at])) };
  const before = cursorOf(store);
  const later = store.db.query(`SELECT id, updated_at AS at FROM records WHERE ${LIVE} AND updated_at > ? ORDER BY updated_at`).all(before) as { id: string; at: number }[];
  const left = later.find(({ id, at }) => ahead[id] !== at)?.at;
  // Several can have changed in the same moment, and then all of them have to be read.
  const cursor = later.findLast(({ at }) => left === undefined || at < left)?.at ?? before;
  const still = new Set(later.filter(({ at }) => at > cursor).map(({ id }) => id));
  store.setSetting(CURSOR, String(cursor));
  change(store, { ahead: Object.fromEntries(Object.entries(ahead).filter(([id, at]) => at > cursor && still.has(id))) });
}

/**
 * The picture goes, with the one that was being written, and is written anew from a selection. What was read stays read.
 * `gone` are records deleted for good. Nothing about them stays, not even their ids.
 */
export function startAgain(store: Store, why: 'deleted' | 'forgotten', now: number, gone: string[] = []) {
  const { ahead, about = [], draft, last } = readReading(store);
  const points = [savedBrief(store), draft].flatMap((brief) => brief?.points?.flatMap(({ record }) => record ?? []) ?? []);
  saveBrief(store, null);
  save(store, {
    ahead: Object.fromEntries(Object.entries(ahead).filter(([id]) => !gone.includes(id))), why, last, wait: why === 'deleted' ? now + QUIET : undefined,
    about: why === 'deleted' ? [...new Set([...points, ...about])].filter((id) => !gone.includes(id)) : undefined,
  });
}

/** Records were deleted for good whose words are not in the picture. Only their ids go. A new picture that is to come waits for the last of them. */
export function forgetRead(store: Store, now: number, gone: string[]) {
  const reading = readReading(store);
  const waits = reading.why === 'deleted';
  if (!waits && !gone.some((id) => id in reading.ahead || reading.about?.includes(id))) return;
  save(store, { ...reading, ahead: Object.fromEntries(Object.entries(reading.ahead).filter(([id]) => !gone.includes(id))), about: reading.about?.filter((id) => !gone.includes(id)), ...(waits && { wait: now + QUIET }) });
}

/** The pictures that can hold words of a record: the one shown and the one being written. */
export const pictures = (store: Store) => [savedBrief(store), readReading(store).draft].filter((brief) => !!brief);

/** The last picture of this version that a model can go on from. */
export const latest = (store: Store) => readReading(store).draft ?? readBrief(store);

/**
 * The records that say most about a workspace, the best first: what the last picture was about, what is late or due soon,
 * what is still open, what changed last and what has the most links. They take turns, so none of them hides the others.
 */
export function selection(store: Store, now: number, count: number, about: string[] = []) {
  const collections = store.listCollections();
  const today = localDay(now);
  const ids = (sql: string, ...values: (string | number)[]) => (store.db.query(sql).all(...values) as { id: string }[]).map(({ id }) => id);
  const states = new Map(collections.filter(({ kind, fields }) => kind === 'tasks' || dueField(fields)).map(({ id, fields }) => [id, fields]));
  const open = (store.db.query(`SELECT id, collection_id AS place, data FROM records WHERE ${LIVE} AND collection_id IN (SELECT value FROM json_each(?)) ORDER BY updated_at DESC, id LIMIT ?`)
    .all(JSON.stringify([...states.keys()]), LOOKED) as { id: string; place: string; data: string }[]).filter(({ place, data }) => {
      const [fields, said] = [states.get(place)!, JSON.parse(data) as RecordData];
      return !finished(fields, said) && unfinished(fields, said);
    }).map(({ id }) => id);
  const lists = [
    about,
    openWork(store).slice(0, count).map(({ id }) => id),
    ids(`SELECT id FROM records WHERE ${LIVE} AND collection_id = 'default-events' AND json_extract(data, '$.start_date') >= ? ORDER BY json_extract(data, '$.start_date'), id LIMIT ?`, today, count),
    open,
    ids(`SELECT id FROM records WHERE ${LIVE} ORDER BY updated_at DESC, id LIMIT ?`, count),
    mostLinked(store, count),
  ];
  const chosen = new Set<string>();
  for (let at = 0; lists.some((list) => at < list.length); at += 1) for (const list of lists) if (list[at]) chosen.add(list[at]!);
  const live = new Set(ids(`SELECT id FROM records WHERE ${LIVE} AND id IN (SELECT value FROM json_each(?))`, JSON.stringify([...chosen])));
  return [...chosen].filter((id) => live.has(id)).slice(0, count);
}

type Rows = Record<string, SummaryRow>;
function savedRows(store: Store): Rows {
  try { return (JSON.parse(store.getSetting(ROWS) ?? 'null') as Rows | null) ?? {}; } catch { return {}; }
}
/** Why the picture was written and in which steps, beside the entry that says so. The reason names no record. */
export function explain(store: Store, event: number, row: SummaryRow) {
  store.setSetting(ROWS, JSON.stringify(Object.fromEntries([...Object.entries(savedRows(store)), [event, row]].slice(-KEPT_ROWS))));
}
export function explained(store: Store) {
  const rows = savedRows(store);
  return (event: number): SummaryRow | undefined => rows[event];
}
