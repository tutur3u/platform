import { z } from 'zod';
import { lower } from '../chat-changes/words';
import type { Collection, Store } from '../db/store';
import { fieldKey } from '../domain/field-keys';
import { FIELD_TYPES } from '../domain/field-types';
import { type Field, fieldsSchema, RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import { openDataset, saveAdded } from './before';
import { type Action, ActionChanged, seenOf } from './types';

export const fieldInput = z.strictObject({
  label: z.string().trim().min(1).max(80),
  type: z.enum(FIELD_TYPES),
  /** For a choice. */
  options: z.array(z.string().trim().min(1).max(80)).min(1).max(30).optional(),
  /** For a relation: the dataset its records link to. */
  target: z.string().regex(RECORD_ID).optional(),
});
export type FieldInput = z.infer<typeof fieldInput>;

/** New fields with keys that nothing has yet. */
export function keyed(fields: readonly FieldInput[], taken = new Set<string>()): Field[] {
  return fields.map(({ label, type, options, target }) => {
    const key = fieldKey(label, taken);
    taken.add(key);
    return { key, label, type, ...(type === 'choice' && options && { options }), ...(type === 'relation' && target && { target }) };
  });
}

/** As the store would take them, with a dataset behind every new link. One that is there already can lead to an archived dataset. */
export function fitting(store: Store, fields: readonly Field[], fresh = fields): Field[] {
  const parsed = fieldsSchema.safeParse(fields);
  if (!parsed.success) throw new LumenError('invalid_fields', 400, parsed.error.issues[0]?.message);
  for (const { target } of fresh) if (target) store.getCollection(target);
  return parsed.data;
}

/** A dataset, or null when it was deleted. */
export function datasetNow(store: Store, id: string): Collection | null {
  try { return store.getCollection(id); } catch (error) {
    if (error instanceof LumenError && error.code === 'not_found') return null;
    throw error;
  }
}

/**
 * Keys that records still have a value under, and those of every field that the dataset ever had. A new field must not bring
 * the values of a removed one back, also when a deleted record or an older version of one returns.
 */
export const usedKeys = (store: Store, id: string) => (store.db.query(`SELECT v.key AS key FROM records r, json_each(r.data) v WHERE r.collection_id = ?1 AND r.deleted = 0
  UNION SELECT json_extract(f.value, '$.key') FROM collection_versions c, json_each(c.fields) f WHERE c.collection_id = ?1`).all(id) as { key: string }[]).map(({ key }) => key);

/** Whether a record says something in this field. A yes or no that nobody ticked says nothing. */
const hasValues = (store: Store, id: string, key: string) => Boolean(store.db.query(`SELECT 1 FROM records WHERE collection_id = ?1 AND deleted = 0
  AND json_type(data, ?2) NOT IN ('null', 'false') AND json_extract(data, ?2) IS NOT '' LIMIT 1`).get(id, `$."${key}"`));

const addInput = z.strictObject({ collectionId: z.string().regex(RECORD_ID), field: fieldInput });
export const addField: Action<z.infer<typeof addInput>, { field: Field; /** The key of a field with this name that is there already. */ same?: string }, { collectionId: string; key: string; was: string }> = {
  input: addInput,
  preview({ store }, { collectionId, field: input }) {
    const collection = openDataset(store, collectionId);
    const [field] = keyed([input], new Set([...collection.fields.map(({ key }) => key), ...usedKeys(store, collectionId)])) as [Field];
    fitting(store, [...collection.fields, field], [field]);
    const same = collection.fields.find(({ label }) => lower(label) === lower(field.label))?.key;
    // The key is no part of it: another field that is saved together with this one can take it first.
    return { look: { field, ...(same && { same }) }, seen: seenOf([collectionId, collection.name, { ...field, key: '' }, same]), asks: [] };
  },
  apply({ store }, { collectionId }, { field }) {
    saveAdded(store, collectionId, [...store.getCollection(collectionId).fields, field], false);
    return { collectionId, key: field.key, was: seenOf(field) };
  },
  undo({ store }, { collectionId, key, was }) {
    const collection = datasetNow(store, collectionId);
    const field = collection?.fields.find((each) => each.key === key);
    // Somebody removed it already.
    if (!collection || !field) return;
    if (seenOf(field) !== was || collection.fields[0] === field || hasValues(store, collectionId, key)) throw new ActionChanged(collection.name);
    saveAdded(store, collectionId, collection.fields.filter((each) => each !== field), true);
  },
};
