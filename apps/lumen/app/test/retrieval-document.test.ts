import { expect, test } from 'bun:test';
import type { Collection, StoredRecord } from '../src/db/store';
import { documentOf, passageText } from '../src/retrieval/document';
import { prepare } from '../src/retrieval/rank';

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

test('a long first field can be found to its end, and places cited earlier stay right', () => {
  const collection = { fields: [
    { key: 'text', label: 'Text', type: 'longtext' }, { key: 'day', label: 'Day', type: 'date' },
  ] } as Collection;
  const text = `${'The tiles are grey and still on order. '.repeat(20)}The oven costs 900.`;
  const doc = documentOf({ id: 'a', data: { text, day: '2026-10-05' } } as unknown as StoredRecord, collection);
  expect(doc.title).toBe(text.slice(0, 200));
  expect(doc.text.startsWith('## Day\n2026-10-05')).toBe(true);
  for (const method of ['lexical', 'outline', 'hybrid'] as const) {
    expect(prepare([doc])('what does the oven cost', method, 1)[0]?.excerpt).toContain('The oven costs 900');
  }
});
