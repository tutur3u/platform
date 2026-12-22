import { expect, test } from 'bun:test';
import type { Collection, StoredRecord } from '../src/db/store';
import { documentOf, passageText } from '../src/retrieval/document';

test('evidence follows schema order and refuses changed records or fields', () => {
  const record: StoredRecord = {
    id: 'test', collectionId: 'notes', createdAt: 1, updatedAt: 2,
    data: { body: 'check pressure', related: 'private-id', title: 'Manual' },
  };
  const collection: Collection = {
    id: 'notes', name: 'Notes', createdAt: 1, updatedAt: 3, count: 1, kind: 'notes',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'body', label: 'Details', type: 'longtext' },
      { key: 'related', label: 'Related', type: 'relation', target: 'notes' },
    ],
  };
  const doc = documentOf(record, collection);
  expect(doc).toEqual({ id: 'test', title: 'Manual', text: '## Details\ncheck pressure' });
  const locator = { start: 11, end: doc.text.length, updatedAt: 2, collectionUpdatedAt: 3 };
  const reordered = { ...record, data: { title: 'Manual', body: 'check pressure' } };
  expect(passageText(reordered, collection, locator)).toBe('check pressure');
  expect(passageText({ ...record, updatedAt: 4 }, collection, locator)).toBe('');
  expect(passageText(record, { ...collection, updatedAt: 4 }, locator)).toBe('');
});
