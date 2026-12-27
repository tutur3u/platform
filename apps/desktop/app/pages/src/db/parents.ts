import type { Database } from 'bun:sqlite';
import { type Field, type RecordData, relationIds, sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import { ORGANIZATIONS, PARENT } from '../mind/types';

/** Whether that field is Lumen's. The person can have one of their own with this key, which means something else. */
export const hasParent = (fields: readonly Field[]) => fields.some(({ key, type, target }) => key === PARENT && type === 'relation' && target === ORGANIZATIONS);

/**
 * An organization is part of one other at most, and never of itself, directly or through others. `strict` refuses anything
 * else, for whoever is writing now. Without it the part that cannot stand is taken out, so a restored record still comes back.
 * Organizations that are gone count for nothing here: when one comes back, its own parent is looked at again.
 */
export function settleParent(db: Database, record: { id?: string; collectionId: string; data: RecordData }, fields: readonly Field[], strict: boolean, before?: RecordData): RecordData {
  const { id, collectionId, data } = record;
  // One that was there already must not stop other fields from being saved.
  if (collectionId !== ORGANIZATIONS || !data[PARENT] || !hasParent(fields) || (before && sameValue(before[PARENT], data[PARENT]))) return data;
  const read = db.query('SELECT data FROM records WHERE id = ? AND collection_id = ? AND deleted = 0');
  const above = (one: string) => { const row = read.get(one, ORGANIZATIONS) as { data: string } | null; return row && relationIds((JSON.parse(row.data) as RecordData)[PARENT]); };
  const ids = relationIds(data[PARENT]);
  const live = ids.filter((one) => one !== id && above(one));
  const loops = (from: string) => {
    const seen = new Set<string>();
    for (let next: string | undefined = from; next && !seen.has(next); next = above(next)?.[0]) { if (next === id) return true; seen.add(next); }
    return false;
  };
  if (strict && (live.length > 1 || (id && (ids.includes(id) || live.some(loops))))) throw new LumenError('organization_parent', 409);
  const kept = live.find((one) => !loops(one)) ?? (live.length ? undefined : ids.find((one) => one !== id));
  return kept === data[PARENT] ? data : { ...data, [PARENT]: kept ?? null };
}
