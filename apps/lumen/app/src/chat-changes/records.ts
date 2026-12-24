import type { ChatScope } from '../chat/types';
import type { LinkedRecord } from '../db/links';
import type { Collection, Store } from '../db/store';
import { LIBRARY, PROFILES } from '../mind/types';
import { lower } from './words';

/** The records and datasets a chat may use. */
export interface Readable {
  describe: (id: string) => LinkedRecord | null;
  has: (id: string) => boolean;
  /** Every one of them, however many there are, because one that is left out could be the one that was meant. */
  all: () => LinkedRecord[];
  datasets: Set<string>;
}

/** Files that were read in and the person's own page are not changed from a chat. */
export const changeable = (store: Store, only?: ReadonlySet<string>): Map<string, Collection> =>
  new Map(store.listCollections().filter(({ id }) => id !== LIBRARY && id !== PROFILES && (!only || only.has(id))).map((collection) => [collection.id, collection]));

/** The records this chat may read, the same ones that its answers can use. */
export function readableIn(store: Store, scope: ChatScope): Readable {
  const { links } = store;
  const ids = scope.kind === 'all' ? null : new Set(scope.ids);
  const describe = (id: string) => {
    const record = links.describe(id);
    return record && record.collectionId !== LIBRARY && record.collectionId !== PROFILES && (!ids || ids.has(scope.kind === 'records' ? id : record.collectionId)) ? record : null;
  };
  const chosen = scope.kind === 'records' ? scope.ids.flatMap((id) => describe(id) ?? []) : null;
  const datasets = new Set(chosen ? chosen.map(({ collectionId }) => collectionId) : changeable(store, ids ?? undefined).keys());
  return { describe, has: (id) => describe(id) !== null, datasets, all: () => chosen ?? [...datasets].flatMap((id) => links.titlesInOrder(id)) };
}

/** Whether an entry can be added to a dataset from this chat. One about chosen records gets no new ones. */
export const opens = (scope: ChatScope, id: string) => scope.kind === 'all' || (scope.kind === 'collections' && scope.ids.includes(id));

/** Entries of exactly this name. A task that is done is no obstacle to another one. */
export const existing = (store: Store, collectionId: string, title: string) =>
  store.links.titlesInOrder(collectionId).filter((record) => lower(record.title) === lower(title) && store.getRecord(record.id).data.done !== true).map(({ id }) => id);
