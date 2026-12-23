import type { Collection, StoredRecord } from '../db/store';
import type { Document } from './types';

const TITLE = 200;

// Field order is defined by the collection, independent of JSON key order.
export function documentOf(record: StoredRecord, collection: Pick<Collection, 'fields'>): Document {
  const [first, ...rest] = collection.fields;
  const title = first && first.type !== 'relation' ? String(record.data[first.key] ?? '') : '';
  const sections = rest.flatMap(field => {
    const value = record.data[field.key];
    if (field.type === 'relation' || value == null || value === '') return [];
    return [`## ${field.label}\n${typeof value === 'string' ? value : JSON.stringify(value)}`];
  });
  // A long first field, such as the text of a note, goes in whole. It stands last, so places cited earlier stay right.
  if (sections.length && title.length > TITLE) sections.push(`## ${first!.label}\n${title}`);
  // Title-only records still need a citable span. Index the title just once.
  return sections.length
    ? { id: record.id, title: title.slice(0, TITLE), text: sections.join('\n\n').slice(0, 50_000) }
    : { id: record.id, title: '', text: title.slice(0, 50_000) };
}

export function passageText(record: StoredRecord, collection: Collection,
  locator: { start: number; end: number; updatedAt: number; collectionUpdatedAt: number }) {
  if (record.collectionId !== collection.id || record.updatedAt !== locator.updatedAt ||
    collection.updatedAt !== locator.collectionUpdatedAt) return '';
  return documentOf(record, collection).text.slice(locator.start, locator.end);
}
