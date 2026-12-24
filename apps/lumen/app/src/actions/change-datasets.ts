import { z } from 'zod';
import { lower } from '../chat-changes/words';
import { HistoryStore } from '../data/history';
import { LIMITS, RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import { definitionAt, ownDataset, recordsAt, versionOf } from './before';
import { datasetNow } from './fields';
import { type Action, ActionChanged, seenOf } from './types';

const collectionId = z.string().regex(RECORD_ID);

const renameInput = z.strictObject({ collectionId, to: z.string().trim().min(1).max(120) });
export const renameDataset: Action<z.infer<typeof renameInput>, { from: string; to: string; /** Another dataset has the name. */ same?: string }, { collectionId: string; version: number; now: string }> = {
  input: renameInput,
  preview({ store }, input) {
    const { id, name } = ownDataset(store, input.collectionId);
    const same = name === input.to ? id : store.listCollections().find((each) => each.id !== id && lower(each.name) === lower(input.to))?.id;
    return { look: { from: name, to: input.to, ...(same && { same }) }, seen: seenOf([id, name, input.to, same]), asks: [] };
  },
  apply({ store }, input, { to }) {
    const version = versionOf(store, input.collectionId);
    store.renameCollection(input.collectionId, to);
    return { collectionId: input.collectionId, version, now: seenOf(to) };
  },
  undo({ store }, { collectionId: id, version, now }) {
    const collection = datasetNow(store, id);
    if (!collection) return;
    if (seenOf(collection.name) !== now) throw new ActionChanged(collection.name);
    store.renameCollection(id, definitionAt(store, version).name);
  },
};

const archiveInput = z.strictObject({ collectionId });
/** The dataset goes away with its entries, as when it is deleted on its page. The history keeps all of it, and Undo is the way back. */
export const archiveDataset: Action<z.infer<typeof archiveInput>, { name: string; count: number; same?: never }, { collectionId: string; from: number; to: number }> = {
  input: archiveInput,
  preview({ store }, input) {
    const { id, name, count } = ownDataset(store, input.collectionId);
    return { look: { name, count }, seen: seenOf([id, name, count]), asks: ['deletes'] };
  },
  apply({ store }, { collectionId: id }) {
    const from = recordsAt(store);
    store.deleteCollection(id);
    return { collectionId: id, from, to: recordsAt(store) };
  },
  undo({ store }, { collectionId: id, from, to }) {
    // It is back already.
    if (datasetNow(store, id)) return;
    store.returnCollection(id);
    // Only what went with it. An entry that was deleted before stays deleted, and one that was deleted for good is no more.
    const gone = store.db.query(`SELECT v.record_id AS id, v.id AS version FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 1 AND r.collection_id = v.collection_id
      WHERE v.collection_id = ?1 AND v.id > ?2 AND v.id <= ?3 AND v.deleted = 1 AND NOT EXISTS (SELECT 1 FROM record_versions n WHERE n.record_id = v.record_id AND n.id > v.id) ORDER BY v.id`).all(id, from, to) as { id: string; version: number }[];
    const history = new HistoryStore(store);
    try {
      for (let at = 0; at < gone.length; at += LIMITS.bulk) history.undoDelete(gone.slice(at, at + LIMITS.bulk));
    } catch (error) {
      // The older versions were cleaned up since.
      throw error instanceof LumenError && error.code === 'history_deleted_version' ? new LumenError('plan_history_gone', 409) : error;
    }
  },
};
