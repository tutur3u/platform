import { z } from 'zod';
import { lower } from '../chat-changes/words';
import { type Field, LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { datasetNow, fieldInput, fitting, keyed } from './fields';
import { type Action, ActionChanged, seenOf } from './types';

const createInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  icon: z.string().max(64).optional(),
  /** The first one names each record. */
  fields: z.array(fieldInput).min(1).max(LIMITS.fields),
});
export const createDataset: Action<z.infer<typeof createInput>, { name: string; fields: Field[]; /** A dataset of this name that is there already. */ same?: string }, { collectionId: string; updatedAt: number }> = {
  input: createInput,
  preview({ store }, { name, fields: input }) {
    const all = store.listCollections();
    if (all.length >= LIMITS.collections) throw new LumenError('limit_reached');
    const fields = fitting(store, keyed(input));
    const same = all.find((collection) => lower(collection.name) === lower(name))?.id;
    return { look: { name, fields, ...(same && { same }) }, seen: seenOf([name, fields, same]), asks: [] };
  },
  apply({ store }, { name, icon }, { fields }) {
    const { id, updatedAt } = store.createCollection({ name, fields, ...(icon && { icon }) });
    return { collectionId: id, updatedAt };
  },
  undo({ store }, { collectionId, updatedAt }) {
    const collection = datasetNow(store, collectionId);
    // Somebody deleted it already.
    if (!collection) return;
    if (collection.updatedAt !== updatedAt || collection.count > 0) throw new ActionChanged(collection.name);
    store.deleteCollection(collectionId);
  },
};
