import { expect, test } from 'bun:test';
import { csvTable } from '../src/previews/csv';
import { linesIn, piecesOf, rowsIn, squeeze } from '../src/previews/passage';
import { documentOf } from '../src/retrieval/document';
import { placeIn } from '../src/ui/lib/source-place';
import type { Collection, StoredRecord } from '../src/ui/types';

const marked = (page: string, text: string, typed = false) => {
  const { bare, from } = squeeze(page);
  return linesIn(bare, { text, typed }).map(([start, end]) => page.slice(from[start]!, from[end - 1]! + 1));
};

test('a passage is found on a page that writes it in another way', () => {
  expect(marked('Before\nĐà Nẵng opens at 7\nAfter', '**Đà Nẵng** opens at 7')).toEqual(['Đà Nẵng opens at 7']);
  expect(marked('The guide says more', '[The guide](https://example.com/a) says')).toEqual(['The guide says']);
  expect(marked('Date\n17 Nov\nHello Bo, the oven is ready.', 'Date: 2026-11-17\n\nHello Bo, the oven is ready.')).toEqual(['Hello Bo, the oven is ready']);
  expect(marked('Evening team\nAll set for tonight 09:02', '23/12/2026, 09:02 - Evening team: All set for tonight')).toEqual(['All set for tonight']);
  expect(marked('Nothing of it', 'The oven is ready')).toEqual([]);
});

test('a line that comes again is the one with the others of its passage around it', () => {
  const page = 'Ada: The oven is on\nBo: See you\nAda: The oven is on\nBo: At seven, then\n';
  const { bare, from } = squeeze(page);
  const [first, second] = linesIn(bare, { text: 'x: The oven is on\nx: At seven, then', typed: false });
  expect(from[first![0]]).toBe(page.lastIndexOf('The oven'));
  expect(from[second![0]]).toBe(page.indexOf('At seven'));
});

test('words that were looked for are found without accents, side by side or alone', () => {
  expect(marked('Kho lạnh 4 độ', 'kho lanh', true)).toEqual(['Kho lạnh']);
  expect(marked('The cold, dark room', 'room cold', true)).toHaveLength(1);
  expect(marked('The cold, dark room', 'oven', true)).toEqual([]);
});

test('the rows of a passage are found by what their cells hold', () => {
  const text = `id,date,city,price\n${Array.from({ length: 30 }, (_, index) => `SO-${100 + index},0${index % 9 + 1}/12/2026,"Huế, ${index}",${index}50.50`).join('\n')}`;
  const sheet = csvTable(text);
  const cited = text.split('\n').slice(11, 14).join('\n');
  expect(rowsIn(sheet, { text: cited, typed: false }).map((row) => sheet.at[row])).toEqual([12, 13, 14]);
  // It begins and ends within a row.
  expect(rowsIn(sheet, { text: cited.slice(5, -6), typed: false }).map((row) => sheet.at[row])).toEqual([13]);
  expect(rowsIn(sheet, { text: 'hue 105', typed: true }).map((row) => sheet.at[row])).toEqual([7, 12]);
  expect(rowsIn(csvTable('name,amount\nRent,\nRent for the hall,20'), { text: 'Rent for the hall,20', typed: false })).toEqual([1]);
});

test('pieces for a PDF are short and cover all of the passage', () => {
  expect(piecesOf({ text: 'one two three four five six seven eight nine', typed: false })).toEqual(['one two three four five', 'six seven eight nine']);
  expect(piecesOf({ text: 'two words', typed: true })).toEqual(['two words', 'two', 'words']);
  expect(piecesOf({ text: Array(500).fill('word').join(' '), typed: false })).toHaveLength(12);
});

test('a cited passage counts from the text of the file, and only for the record as it was', () => {
  const collection = { id: 'mind-library', updatedAt: 1, fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'topics', label: 'Topics', type: 'text' }, { key: 'text', label: 'Text', type: 'longtext' }] } as unknown as Collection;
  const text = Array.from({ length: 40 }, (_, index) => `Line ${index}: the oven is on.`).join('\n');
  const record = { id: 'r', collectionId: 'mind-library', updatedAt: 5, data: { title: 'Plan', topics: 'oven', text } } as unknown as StoredRecord;
  const start = documentOf(record, collection).text.indexOf('Line 20');
  const passage = { start, end: start + 25, updatedAt: 5, collectionUpdatedAt: 1 };
  expect(placeIn(record, collection, { record: 'r', passage })).toEqual({ text: 'Line 20: the oven is on.\n', typed: false });
  expect(placeIn({ ...record, updatedAt: 6 }, collection, { record: 'r', passage })).toBeUndefined();
  expect(placeIn(record, collection, { record: 'other', passage })).toBeUndefined();
  expect(placeIn(record, collection, { record: 'r', passage: { ...passage, start: 0, end: 50_000 } })).toBeUndefined();
  expect(placeIn(record, collection, { record: 'r', typed: 'oven' })).toEqual({ text: 'oven', typed: true });
  // All of it was cited, so the line that fits the answer says where.
  expect(placeIn(record, collection, { record: 'r', passage: { ...passage, start: 0, end: 50_000 }, line: 'Line 7: the oven is on.' })).toEqual({ text: 'Line 7: the oven is on.', typed: false });
  expect(placeIn(record, collection, { record: 'r', passage, line: 'Line 7' })).toMatchObject({ text: 'Line 20: the oven is on.\n' });
});
