import { RAW_MAX_TEXT } from '../data/raw-types';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LIBRARY } from './types';

/** How much of a file its record holds, in characters from the beginning. `total` is null when nobody counted all of it. */
export interface ReadShare { read: number; total: number | null }

/** The reason kept with a file that was longer than a record holds. Its length follows, 0 when it could not be counted. */
export const CUT = 'mind_long';
/** The same, for a query of `mind_files`. */
export const IS_CUT = `coalesce(reason, '') GLOB '${CUT}*'`;
export const cutReason = (total: number | null) => `${CUT}:${total ?? 0}`;
/** A file that an earlier version cut without counting it. */
export const uncounted = (reason: string | null) => reason === CUT;

export function shareOf(reason: string | null): ReadShare | null {
  const [name, total] = (reason ?? '').split(':');
  return name === CUT ? { read: LIMITS.longtext, total: Number(total) || null } : null;
}

/** Those of these records that hold only the beginning of their file, whether it came from a folder or zip or its original is kept. */
export function readShares(store: Store, ids: readonly string[]): Map<string, ReadShare> {
  const shares = new Map<string, ReadShare>();
  if (!ids.length) return shares;
  const wanted = JSON.stringify([...new Set(ids)]);
  const originals = store.db.query(`SELECT r.id, r.collection_id AS collection, r.data, x.raw_id AS raw, length(x.text) AS n, substr(x.text, 1, 300) AS head
    FROM json_each(?) w JOIN records r ON r.id = w.value
    JOIN raw_extracts x ON x.raw_id = (SELECT raw_id FROM record_versions WHERE record_id = r.id AND raw_id IS NOT NULL ORDER BY id DESC LIMIT 1)
    WHERE length(x.text) > ?`).all(wanted, LIMITS.longtext) as { id: string; collection: string; data: string; raw: string; n: number; head: string }[];
  for (const { id, collection, data, raw, n, head } of originals) {
    // A record that a model wrote from an original is not the beginning of it.
    const copied = collection === LIBRARY || Object.values(JSON.parse(data) as object).some((value) => typeof value === 'string' && value.startsWith(head.trim()));
    if (!copied) continue;
    // No more than this is kept beside an original, so a text that fills it can be longer.
    const full = n > RAW_MAX_TEXT / 2 && (store.db.query('SELECT text FROM raw_extracts WHERE raw_id = ?').get(raw) as { text: string }).text.length >= RAW_MAX_TEXT;
    shares.set(id, { read: LIMITS.longtext, total: full ? null : n });
  }
  const files = store.db.query(`SELECT record_id AS id, reason FROM mind_files WHERE record_id IN (SELECT value FROM json_each(?)) AND ${IS_CUT}`).all(wanted) as { id: string; reason: string }[];
  for (const { id, reason } of files) shares.set(id, shareOf(reason)!);
  return shares;
}

/** Null when the record holds all of its file, or was made from none. */
export const readShare = (store: Store, record: string): ReadShare | null => readShares(store, [record]).get(record) ?? null;
