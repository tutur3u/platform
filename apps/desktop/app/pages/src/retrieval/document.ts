import type { Collection, StoredRecord } from '../db/store';
import { MAY_BE_HIDDEN } from '../data/mail-notes';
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

/** A part of a text for a model. When it begins within a line of words that may be hidden, their mark comes first. */
export function partOf(text: string, start: number, end: number) {
  const part = text.slice(start, end);
  const line = start > 0 ? text.lastIndexOf('\n', start - 1) + 1 : 0;
  return part && text.slice(line, start + MAY_BE_HIDDEN.length - 1).includes(MAY_BE_HIDDEN) ? `${MAY_BE_HIDDEN} ${part}` : part;
}

/** What a citation shows and looks for in its file, so exactly the words that stand there. */
export function passageText(record: StoredRecord, collection: Collection,
  locator: { start: number; end: number; updatedAt: number; collectionUpdatedAt: number }) {
  if (record.collectionId !== collection.id || record.updatedAt !== locator.updatedAt ||
    collection.updatedAt !== locator.collectionUpdatedAt) return '';
  return documentOf(record, collection).text.slice(locator.start, locator.end);
}
