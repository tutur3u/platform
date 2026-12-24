import { z } from 'zod';
import type { Store } from '../db/store';
import type { Field } from '../domain/fields';
import { sameText } from '../domain/same-text';
import { LumenError } from '../errors';
import { fieldOf, ownDataset } from './before';
import { fieldInput, fitting, keyed, usedKeys } from './fields';

/*
 * Adds one field or one choice to a dataset of the person's own, right where somebody types. The dataset is read in the
 * transaction that saves it, so two that come at the same moment are both kept.
 */

export function growField(store: Store, id: string, input: unknown): Field {
  const wanted = fieldInput.safeParse(input);
  if (!wanted.success) throw new LumenError('invalid_fields', 400, wanted.error.issues[0]?.message);
  return store.db.transaction(() => {
    const { fields } = ownDataset(store, id);
    const [field] = keyed([wanted.data], new Set([...fields.map(({ key }) => key), ...usedKeys(store, id)])) as [Field];
    store.updateFields(id, fitting(store, [...fields, field], [field]));
    return field;
  }).immediate();
}

const choiceName = z.string().trim().min(1).max(80);
/** Returns the choice as the dataset has it: one that reads the same is that choice. */
export function growChoice(store: Store, id: string, key: string, input: unknown): string {
  const wanted = choiceName.safeParse(input);
  if (!wanted.success) throw new LumenError('invalid_name');
  return store.db.transaction(() => {
    const collection = ownDataset(store, id);
    const field = fieldOf(collection, key);
    if (field.type !== 'choice') throw new LumenError('invalid_fields');
    const options = field.options ?? [];
    const there = options.find((option) => sameText(option, wanted.data));
    if (there !== undefined) return there;
    store.updateFields(id, collection.fields.map((each) => each === field ? { ...field, options: [...options, wanted.data] } : each));
    return wanted.data;
  }).immediate();
}
