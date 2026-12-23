import type { Store, StoredRecord } from '../db/store';
import { type RecordData, sameValue } from '../domain/fields';
import { resolveRelations, type UnresolvedRelation } from '../domain/resolve-relations';

/**
 * Rows of a file can link to each other, as a part of an organization does to one that stands in a row below it. Once all
 * of them are there, the titles that no older record had are looked for among them. A row never links to itself this way.
 * It belongs in the transaction that added the records, so links that cannot be leave none of them behind.
 */
export function linkRows(store: Store, collectionId: string, rows: readonly unknown[], made: StoredRecord[], missing: UnresolvedRelation[]): { records: StoredRecord[]; unresolved: UnresolvedRelation[] } {
  const own = store.getCollection(collectionId).fields.filter(({ type, target }) => type === 'relation' && target === collectionId);
  if (!own.length) return { records: made, unresolved: missing };
  const { records: found, unresolved } = resolveRelations(own, rows, () => store.links.titlesInOrder(collectionId));
  const itself: UnresolvedRelation[] = [];
  const records = made.map((record, row) => {
    const changes: RecordData = {};
    for (const { key } of own) {
      const ids = (found[row] as Record<string, unknown>)[key];
      if (!Array.isArray(ids) || !ids.length) continue;
      const others = ids.filter((id) => id !== record.id);
      if (others.length < ids.length) itself.push({ row, field: key, value: String((rows[row] as Record<string, unknown>)[key]) });
      const value = [...new Set(others)].join(',') || null;
      if (!sameValue(record.data[key], value)) changes[key] = value;
    }
    return Object.keys(changes).length ? store.updateRecord(record.id, { ...record.data, ...changes }, undefined, 'import') : record;
  });
  return { records, unresolved: [...missing.filter(({ field }) => !own.some(({ key }) => key === field)), ...unresolved, ...itself] };
}
