import { call } from '../../this-mac';
import type { Collection, StoredRecord } from '../../types';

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
