import { parseTags } from '../db/links';
import type { Store } from '../db/store';
import { recordsWith } from '../db/word-filter';
import { LumenError } from '../errors';
import type { ReviewService } from '../review/service';
import { connectedIds } from './connections';
import { openWork } from './open-work';
import { BY_HAND } from './types';

/** One record in the list of every collection: enough to find, sort and group it, without its whole text. */
export interface RecordSummary {
  id: string;
  collectionId: string;
  title: string;
  /** The beginning of the collection's first long text. */
  text?: string;
  status?: string;
  date?: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  synthetic?: boolean;
  /** The connected source it was read from, or BY_HAND. Absent when it was written in Lumen. */
  source?: string;
  /** The due date of work that is not finished. */
  due?: string;
  /** Whether nothing links to it and it links to nothing. */
  alone?: boolean;
}

export interface ExplorerSummary {
  /** Live records and the latest read for each connected source, by id. */
  sources: Record<string, { records: number; lastAt: number | null }>;
  /** Records made from what was added by hand. */
  byHand: number;
  /** What waits for the person: inputs to review and suggested connections. */
  waiting: { inputs: number; links: number };
}

export interface RecordSource {
  /** A connected source's id, or BY_HAND. */
  id: string;
  /** The source's name. Null for what was added by hand. */
  name: string | null;
  /** The file in the source, or the title of the original input. */
  item: string;
  /** The original input, when one was kept. */
  input: string | null;
  at: number;
}

const EXCERPT = 180;
/** The newest file that made each record. A record can have been read from two sources. */
const MADE = `SELECT f.record_id AS id, f.source_id AS source, s.kind, s.name, f.path, max(f.updated_at) AS at
  FROM mind_files f JOIN mind_sources s ON s.id = f.source_id WHERE f.record_id IS NOT NULL`;
type Made = { id: string; source: string; kind: string; name: string; path: string; at: number };

const ACCEPTED = "SELECT DISTINCT record_id AS id FROM raw_reviews WHERE state = 'accepted' AND record_id IS NOT NULL";

/** The source of each record that has one. A connected source is named before an input added by hand. */
function origins(store: Store) {
  const made = new Map((store.db.query(ACCEPTED).all() as { id: string }[]).map(({ id }) => [id, BY_HAND]));
  for (const row of store.db.query(`${MADE} GROUP BY f.record_id`).all() as Made[]) made.set(row.id, row.kind === 'upload' ? BY_HAND : row.source);
  return made;
}

/** Every record of every collection, the last changed first. */
export function recordSummaries(store: Store): RecordSummary[] {
  const from = origins(store);
  const due = new Map(openWork(store).map(({ id, date }) => [id, date]));
  const connected = connectedIds(store);
  const all = store.listCollections().flatMap(({ id: collectionId, fields }) => {
    const find = (test: (field: (typeof fields)[number]) => boolean) => fields.find(test)?.key;
    // Field keys are [a-z0-9_], so they can stand in the query.
    const read = (key: string | undefined) => key ? `json_extract(data, '$.${key}')` : 'NULL';
    const rows = store.db.query(`
      SELECT id, created_at AS createdAt, updated_at AS updatedAt, synthetic, ${read(fields[0]!.key)} AS title,
        substr(${read(find((field) => field.type === 'longtext'))}, 1, ${EXCERPT}) AS text,
        ${read(find((field) => field.type === 'choice' && ['status', 'state', 'stage'].includes(field.key)))} AS status,
        ${read(find((field) => field.type === 'date'))} AS date,
        ${read(find((field) => (field.type === 'text' || field.type === 'choice') && (['tags', 'tag', 'labels'].includes(field.key) || /^(tags?|thẻ|nhãn)$/i.test(field.label))))} AS tags
      FROM records WHERE collection_id = ? AND deleted = 0`).all(collectionId) as {
        id: string; createdAt: number; updatedAt: number; synthetic: number; title: unknown; text: unknown; status: unknown; date: unknown; tags: unknown;
      }[];
    return rows.map((row): RecordSummary => {
      const source = from.get(row.id);
      return {
        id: row.id, collectionId, title: String(row.title ?? ''), createdAt: row.createdAt, updatedAt: row.updatedAt,
        ...(row.text ? { text: String(row.text) } : {}), ...(row.status ? { status: String(row.status) } : {}),
        ...(row.date ? { date: String(row.date) } : {}), ...(row.tags ? { tags: parseTags(String(row.tags)) } : {}),
        ...(row.synthetic ? { synthetic: true } : {}), ...(source ? { source } : {}),
        ...(due.has(row.id) ? { due: due.get(row.id)! } : {}), ...(connected.has(row.id) ? {} : { alone: true }),
      };
    });
  });
  return all.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

/** Records with the words anywhere in their values, as the search inside one collection does, and whether the accents are as typed. */
export const matchingRecords = (store: Store, words: string) => recordsWith(store.db, words.slice(0, 200));

export function explorerSummary(store: Store, review: ReviewService): ExplorerSummary {
  const live = new Set((store.db.query('SELECT r.id FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.deleted = 0 AND c.deleted = 0').all() as { id: string }[]).map(({ id }) => id));
  const sources: ExplorerSummary['sources'] = {};
  let byHand = 0;
  for (const [id, source] of origins(store)) {
    if (!live.has(id)) continue;
    if (source === BY_HAND) byHand += 1;
    else (sources[source] ??= { records: 0, lastAt: null }).records += 1;
  }
  const last = store.db.query("SELECT source_id AS id, max(ts) AS at FROM mind_events WHERE kind IN ('added', 'updated') AND source_id IS NOT NULL GROUP BY source_id").all() as { id: string; at: number }[];
  for (const { id, at } of last) (sources[id] ??= { records: 0, lastAt: null }).lastAt = at;
  const inputs = (store.db.query(`SELECT count(*) AS n FROM raw_inputs i WHERE 'review' =
    (SELECT state FROM raw_reviews WHERE raw_id = i.id ORDER BY rowid DESC LIMIT 1)`).get() as { n: number }).n;
  return { sources, byHand, waiting: { inputs, links: review.report().items.filter((item) => item.kind === 'connect').length } };
}

/** Where a record came from, or null for one written in Lumen. */
export function recordSource(store: Store, id: string): RecordSource | null {
  if (!store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id)) throw new LumenError('not_found', 404);
  const input = store.db.query(`SELECT i.id, i.title, i.origin, i.ts FROM raw_reviews r JOIN raw_inputs i ON i.id = r.raw_id
    WHERE r.record_id = ? AND r.state = 'accepted' ORDER BY r.rowid DESC LIMIT 1`).get(id) as { id: string; title: string; origin: string; ts: number } | null;
  const file = store.db.query(`${MADE} AND f.record_id = ? GROUP BY f.record_id`).get(id) as Made | null;
  if (file && file.kind !== 'upload') return { id: file.source, name: file.name, item: file.path, input: input?.id ?? null, at: file.at };
  if (input) return { id: BY_HAND, name: null, item: input.title || input.origin, input: input.id, at: input.ts };
  // An added file is kept under an id of its own, so only its name says something.
  return file && { id: BY_HAND, name: null, item: file.path.split('/').at(-1)!, input: null, at: file.at };
}
