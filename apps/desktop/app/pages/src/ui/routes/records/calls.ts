import { change } from '../../lib/change';
import { call } from '../../this-mac';
import type { Collection, RecordData, StoredRecord } from '../../types';

type Identity = Pick<StoredRecord, 'id' | 'collectionId' | 'updatedAt'>;
export type Summary = Identity & {
  title: string;
};
export type Catalogue = { collections: Collection[]; records: Summary[] };
export type Matches = { ids: string[]; exact: string[] };

async function read<T>(name: string, values: object = {}): Promise<T> {
  const answer = await call(name, values);
  if (!answer.ok) throw new Error();
  const value = answer.value;
  // A cancelled read carries only a code, never a catalogue, hits or record.
  if (!value || typeof value !== 'object' || 'code' in value) throw new Error();
  return value as T;
}

export function listRecords(): Promise<Catalogue> {
  return read('records.list');
}

export function matches(q: string): Promise<Matches> {
  return read('records.matches', { q });
}

export function detail(id: string): Promise<StoredRecord> {
  return read('records.detail', { id });
}

export const addRecord = async (collection: string, data: RecordData) =>
  (await change('records.add', { collection, data })).code;

/** `base` holds what the changed fields were. Any other value since is refused. */
export const saveRecord = async (
  id: string,
  changes: RecordData,
  before: RecordData
) => {
  const base = Object.fromEntries(
    Object.keys(changes).map((key) => [key, before[key] ?? null])
  );
  return (await change('records.save', { id, changes, base })).code;
};

/** What brings a deleted record back. */
export type Undo = { id: string; version: number };
/** Hears what became of one change, also when its form or dialog is gone by then. */
export type Tell = {
  saved: (word: 'added' | 'saved') => void;
  removed: (undo: Undo) => void;
  failed: (code: string) => void;
  /** Nobody knows whether it was done, so the list is read again. */
  unsure: () => void;
};
/** The app asks over the window before it deletes. */
export const removeRecord = (id: string) =>
  change<Undo>('records.remove', { id });
export const bringBack = async ({ id, version }: Undo) =>
  (await change('records.bringBack', { id, version })).code;
