import type { Collection, Store } from '../db/store';
import type { Field, RecordData, RecordValue } from '../domain/fields';
import { isBuiltIn, isDefaultCollection } from '../domain/templates';
import { withVersionContext } from '../data/history-context';
import { LumenError } from '../errors';
import { factValue } from '../facts/follow';

/** The most entries that one change of a field writes. */
export const REWRITE_MAX = 5_000;

/** A dataset of the person's own. Lumen's own ones keep their name and fields. */
export function ownDataset(store: Store, id: string): Collection {
  const collection = store.getCollection(id);
  if (isBuiltIn(collection)) throw new LumenError('cannot_edit_default');
  return collection;
}
/** A dataset that takes more fields and choices: one of the person's own, or one that Lumen brings, such as Contacts. */
export function openDataset(store: Store, id: string): Collection {
  return isDefaultCollection(id) ? store.getCollection(id) : ownDataset(store, id);
}
/** Saves the fields after some were added to it, or after what was added is taken away again. */
export function saveAdded(store: Store, id: string, fields: Field[], taken: boolean) {
  if (!isDefaultCollection(id)) store.updateFields(id, fields); else if (taken) store.narrowBuiltIn(id, fields); else store.widenBuiltIn(id, fields);
}
export function fieldOf({ fields }: Collection, key: string): Field {
  const field = fields.find((each) => each.key === key);
  if (!field) throw new LumenError('not_found', 404);
  return field;
}

/** The entry in the history of a dataset that says how it is now. A receipt keeps this number and no name. */
export function versionOf(store: Store, id: string): number {
  const { version } = store.db.query('SELECT max(id) AS version FROM collection_versions WHERE collection_id = ?').get(id) as { version: number | null };
  if (version === null) throw new LumenError('not_found', 404);
  return version;
}
export function definitionAt(store: Store, version: number): { name: string; fields: Field[] } {
  const row = store.db.query('SELECT name, fields FROM collection_versions WHERE id = ?').get(version) as { name: string; fields: string } | null;
  if (!row) throw new LumenError('plan_history_gone', 409);
  return { name: row.name, fields: JSON.parse(row.fields) as Field[] };
}
/** The newest entry in the history of all records. What an action writes has higher numbers. */
export const recordsAt = (store: Store) => (store.db.query('SELECT coalesce(max(id), 0) AS version FROM record_versions').get() as { version: number }).version;

/** How many entries say something in this field, or say just this. A yes or no that nobody ticked says nothing. */
export const filled = (store: Store, id: string, key: string, value?: string) => (store.db.query(`SELECT count(*) AS n FROM records WHERE collection_id = ?1 AND deleted = 0
  AND json_type(data, ?2) NOT IN ('null', 'false') AND json_extract(data, ?2) IS NOT '' AND (?3 IS NULL OR json_extract(data, ?2) = ?3)`).get(id, `$."${key}"`, value ?? null) as { n: number }).n;

/** The entries that have a word in this field, also one that is no choice there. */
export const holding = (store: Store, id: string, key: string, value: string) => (store.db.query('SELECT id FROM records WHERE collection_id = ? AND deleted = 0 AND json_extract(data, ?) = ?')
  .all(id, `$."${key}"`, value) as { id: string }[]).map((record) => record.id);

/**
 * Writes another value into one field of the entries. Each keeps its old version in the history, and a fact that follows
 * the field stays the same fact in other words. The caller owns the transaction.
 */
export function rewriteField(store: Store, id: string, key: string, next: (value: RecordValue, record: string) => RecordValue) {
  const rows = store.db.query('SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0').all(id) as { id: string; data: string }[];
  const say = store.db.query("UPDATE facts SET value = ?, updated_at = max(?, updated_at + 1) WHERE record_id = ? AND field = ? AND state = 'current' AND value = ?");
  for (const row of rows) {
    const data = JSON.parse(row.data) as RecordData;
    const before = data[key] ?? null;
    const after = next(before, row.id);
    if (after === before) continue;
    if (factValue(after)) say.run(factValue(after), Date.now(), row.id, key, factValue(before));
    withVersionContext(store.db, { actor: 'user', kind: 'edit' }, () => store.restoreRecord(row.id, { ...data, [key]: after }, false));
  }
}

/** The facts that follow a field, so that Undo can give them back to it. */
export const factsOf = (store: Store, id: string, key: string) =>
  (store.db.query('SELECT f.id FROM facts f JOIN records r ON r.id = f.record_id WHERE r.collection_id = ? AND f.field = ?').all(id, key) as { id: string }[]).map((fact) => fact.id);
/** They follow their field again, as long as they still say what stands there and nothing else does. */
export function attachFacts({ db }: Store, facts: readonly string[], { key, label }: Field) {
  const read = db.query(`SELECT f.state, f.value, r.data, EXISTS (SELECT 1 FROM facts o WHERE o.record_id = f.record_id AND o.field = ?2 AND o.state = 'current') AS taken
    FROM facts f JOIN records r ON r.id = f.record_id WHERE f.id = ?1 AND f.field IS NULL`);
  for (const id of facts) {
    const fact = read.get(id, key) as { state: string; value: string; data: string; taken: number } | null;
    if (!fact || (fact.state === 'current' && (fact.taken || factValue((JSON.parse(fact.data) as RecordData)[key]) !== fact.value))) continue;
    db.query('UPDATE facts SET field = ?, label = ? WHERE id = ?').run(key, label, id);
  }
}
