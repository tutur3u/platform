import { z } from 'zod';
import { lower } from '../chat-changes/words';
import type { Collection } from '../db/store';
import { type Field, RECORD_ID } from '../domain/fields';
import { sameText } from '../domain/same-text';
import { LumenError } from '../errors';
import { attachFacts, definitionAt, factsOf, fieldOf, filled, holding, openDataset, ownDataset, REWRITE_MAX, rewriteField, saveAdded, versionOf } from './before';
import { datasetNow, fitting } from './fields';
import { type Action, ActionChanged, seenOf } from './types';

const place = { collectionId: z.string().regex(RECORD_ID), key: z.string().max(40) };
const option = z.string().trim().min(1).max(80);
const changed = ({ fields }: Collection, key: string, more: Partial<Field>) => fields.map((each) => each.key === key ? { ...each, ...more } : each);
const keysOf = ({ fields }: Collection) => seenOf(fields.map(({ key }) => key));
/** The fields with this one right after another. Without the other it goes to the end. */
function placed(fields: readonly Field[], field: Field, after: string) {
  const rest = fields.filter(({ key }) => key !== field.key);
  const at = rest.findIndex(({ key }) => key === after) + 1;
  return at ? [...rest.slice(0, at), field, ...rest.slice(at)] : [...rest, field];
}
/** The first field names each entry, so it keeps its place. */
function later(collection: Collection, key: string) {
  const field = fieldOf(collection, key);
  if (collection.fields[0] === field) throw new LumenError('invalid_fields');
  return { field, after: collection.fields[collection.fields.indexOf(field) - 1]!.key };
}

const renameInput = z.strictObject({ ...place, to: option });
export const renameField: Action<z.infer<typeof renameInput>, { from: string; to: string; /** The field that has the name. */ same?: string }, { collectionId: string; key: string; version: number; now: string }> = {
  input: renameInput,
  preview({ store }, { collectionId, key, to }) {
    const collection = ownDataset(store, collectionId);
    const { label } = fieldOf(collection, key);
    const same = label === to ? key : collection.fields.find((each) => each.key !== key && lower(each.label) === lower(to))?.key;
    return { look: { from: label, to, ...(same && { same }) }, seen: seenOf([collectionId, collection.name, key, label, to, same]), asks: [] };
  },
  apply({ store }, { collectionId, key }, { to }) {
    const version = versionOf(store, collectionId);
    store.updateFields(collectionId, changed(store.getCollection(collectionId), key, { label: to }));
    return { collectionId, key, version, now: seenOf(to) };
  },
  undo({ store }, { collectionId, key, version, now }) {
    const collection = datasetNow(store, collectionId);
    if (!collection) return;
    const [field, before] = [collection.fields.find((each) => each.key === key), definitionAt(store, version).fields.find((each) => each.key === key)];
    if (!field || !before || seenOf(field.label) !== now) throw new ActionChanged(collection.name);
    store.updateFields(collectionId, changed(collection, key, { label: before.label }));
  },
};

const moveInput = z.strictObject({ ...place, after: z.string().max(40) });
export const moveField: Action<z.infer<typeof moveInput>, { label: string; after: string; same?: string }, { collectionId: string; key: string; after: string; now: string }> = {
  input: moveInput,
  preview({ store }, { collectionId, key, after }) {
    const collection = ownDataset(store, collectionId);
    const { field, after: before } = later(collection, key);
    const other = fieldOf(collection, after);
    if (other === field) throw new LumenError('invalid_fields');
    return { look: { label: field.label, after: other.label, ...(before === after && { same: key }) }, seen: seenOf([collection.name, field.label, other.label, keysOf(collection)]), asks: [] };
  },
  apply({ store }, { collectionId, key, after }) {
    const collection = store.getCollection(collectionId);
    const { field, after: before } = later(collection, key);
    return { collectionId, key, after: before, now: keysOf(store.updateFields(collectionId, placed(collection.fields, field, after))) };
  },
  undo({ store }, { collectionId, key, after, now }) {
    const collection = datasetNow(store, collectionId);
    if (!collection) return;
    if (keysOf(collection) !== now) throw new ActionChanged(collection.name);
    store.updateFields(collectionId, placed(collection.fields, fieldOf(collection, key), after));
  },
};

const removeInput = z.strictObject(place);
/** The values stay in the entries, where nothing shows them, and in the history. */
export const removeField: Action<z.infer<typeof removeInput>, { label: string; count: number; same?: never }, { collectionId: string; key: string; after: string; version: number; facts: string[] }> = {
  input: removeInput,
  preview({ store }, { collectionId, key }) {
    const collection = ownDataset(store, collectionId);
    const { field } = later(collection, key);
    const count = filled(store, collectionId, key);
    return { look: { label: field.label, count }, seen: seenOf([collectionId, collection.name, field, count]), asks: ['deletes'] };
  },
  apply({ store }, { collectionId, key }) {
    const collection = store.getCollection(collectionId);
    const [{ after }, version] = [later(collection, key), versionOf(store, collectionId)];
    const facts = factsOf(store, collectionId, key);
    store.updateFields(collectionId, collection.fields.filter((each) => each.key !== key));
    return { collectionId, key, after, version, facts };
  },
  undo({ store }, { collectionId, key, after, version, facts }) {
    const collection = datasetNow(store, collectionId);
    if (!collection) return;
    const field = definitionAt(store, version).fields.find((each) => each.key === key);
    // Another field took its place since, and the values belong to that one now.
    if (!field || collection.fields.some((each) => each.key === key)) throw new ActionChanged(collection.name);
    store.updateFields(collectionId, placed(collection.fields, field, after));
    attachFacts(store, facts, field);
  },
};
const choicesOf = (collection: Collection, key: string) => {
  const field = fieldOf(collection, key);
  if (field.type !== 'choice') throw new LumenError('invalid_fields');
  return { field, options: field.options ?? [] };
};
const addInput = z.strictObject({ ...place, options: z.array(option).min(1).max(30) });
export const addChoices: Action<z.infer<typeof addInput>, { label: string; options: string[]; same?: string }, { collectionId: string; key: string; added: string[]; /** Entries that had such a word before it was a choice. */ held: string[] }> = {
  input: addInput,
  preview({ store }, { collectionId, key, options: wanted }) {
    const collection = openDataset(store, collectionId);
    const { field, options } = choicesOf(collection, key);
    const fresh = wanted.filter((each, at) => ![...options, ...wanted.slice(0, at)].some((one) => sameText(one, each)));
    fitting(store, changed(collection, key, { options: [...options, ...fresh] }), []);
    return { look: { label: field.label, options: fresh, ...(!fresh.length && { same: key }) }, seen: seenOf([collection.name, field, fresh]), asks: [] };
  },
  apply({ store }, { collectionId, key }, { options: fresh }) {
    const collection = store.getCollection(collectionId);
    const held = fresh.flatMap((each) => holding(store, collectionId, key, each));
    saveAdded(store, collectionId, changed(collection, key, { options: [...choicesOf(collection, key).options, ...fresh] }), false);
    return { collectionId, key, added: fresh.map(seenOf), held };
  },
  undo({ store }, { collectionId, key, added, held }) {
    const collection = datasetNow(store, collectionId);
    const field = collection?.fields.find((each) => each.key === key);
    if (!collection || !field) return;
    const [kept, gone] = [(field.options ?? []).filter((each) => !added.includes(seenOf(each))), (field.options ?? []).filter((each) => added.includes(seenOf(each)))];
    if (field.type !== 'choice' || !kept.length || gone.some((each) => holding(store, collectionId, key, each).some((id) => !held.includes(id)))) throw new ActionChanged(collection.name);
    if (gone.length) saveAdded(store, collectionId, changed(collection, key, { options: kept }), true);
  },
};

const choiceInput = z.strictObject({ ...place, from: option, to: option });
/** Every entry that has the choice gets its new name too. */
export const renameChoice: Action<z.infer<typeof choiceInput>, { label: string; from: string; to: string; count: number; same?: string }, { collectionId: string; key: string; at: number; version: number; now: string; /** Entries that had the new word already, although it was no choice. */ held: string[] }> = {
  input: choiceInput,
  preview({ store }, { collectionId, key, from: written, to }) {
    const collection = ownDataset(store, collectionId);
    const { field, options } = choicesOf(collection, key);
    const from = options.find((each) => sameText(each, written));
    if (!from) throw new LumenError('not_found', 404);
    // Two choices are not made one: nobody could tell their entries apart again.
    const same = from === to || options.some((each) => each !== from && sameText(each, to));
    const count = filled(store, collectionId, key, from);
    if (count > REWRITE_MAX) throw new LumenError('limit_reached');
    return { look: { label: field.label, from, to, count, ...(same && { same: key }) }, seen: seenOf([collection.name, field, from, to, count]), asks: [] };
  },
  apply({ store }, { collectionId, key }, { from, to }) {
    const version = versionOf(store, collectionId);
    const collection = store.getCollection(collectionId);
    const { options } = choicesOf(collection, key);
    const held = holding(store, collectionId, key, to);
    store.updateFields(collectionId, changed(collection, key, { options: options.map((each) => each === from ? to : each) }));
    rewriteField(store, collectionId, key, (value) => value === from ? to : value);
    return { collectionId, key, at: options.indexOf(from), version, now: seenOf(to), held };
  },
  undo({ store }, { collectionId, key, at, version, now, held }) {
    const collection = datasetNow(store, collectionId);
    if (!collection) return;
    const field = collection.fields.find((each) => each.key === key);
    const [to, before] = [field?.options?.find((each) => seenOf(each) === now), definitionAt(store, version).fields.find((each) => each.key === key)?.options?.[at]];
    if (field?.type !== 'choice' || !to || !before || field.options!.some((each) => each !== to && sameText(each, before))) throw new ActionChanged(collection.name);
    store.updateFields(collectionId, changed(collection, key, { options: field.options!.map((each) => each === to ? before : each) }));
    // Also the entries that got it since: it is the same choice. Those that had the word before keep it.
    const own = new Set(held);
    rewriteField(store, collectionId, key, (value, id) => value === to && !own.has(id) ? before : value);
  },
};
