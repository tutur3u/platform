import type { StoredRecord, Store } from '../db/store';
import { prepare } from './rank';
import type { Hit, Method } from './types';

import { documentOf } from './document';

export function evidenceFor(store: Store, records: StoredRecord[], question: string, method: Exclude<Method, 'classic'>, vectors: string[]) {
  const available = new Map(records.map(record => [record.id, record]));
  // The ranker apportions its character budget across the pool, including the last record.
  const collections = new Map([...new Set(records.map(r => r.collectionId))].map(id => [id, store.getCollection(id)]));
  const docs = records.map(record => documentOf(record, collections.get(record.collectionId)!));
  const search = prepare(docs);
  const hits = new Map<string, Hit>();
  const selected: StoredRecord[] = [];
  for (const hit of search(question, method, 20, vectors)) {
    const record = available.get(hit.id);
    if (!record || hits.has(record.id)) continue;
    selected.push(record);
    hits.set(record.id, hit);
  }
  return { selected, hits };
}
