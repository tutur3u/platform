import { expect, test } from 'bun:test';
import { CHUNK, importChunks } from '../src/ui/lib/import-chunks';

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

test('short rows go 1,000 at a time, in order', () => {
  const rows = Array.from({ length: 2_146 }, (_, n) => ({ data: { title: `Row ${n}` }, origin: null }));
  const chunks = importChunks(rows);
  expect(chunks.map((chunk) => chunk.length)).toEqual([1_000, 1_000, 146]);
  expect(chunks.flat()).toEqual(rows);
});

test('a long source repeated for every row makes more requests, not larger ones', () => {
  const rows = Array.from({ length: 1_000 }, (_, n) => ({ data: { title: `Row ${n}` }, origin: 'ư'.repeat(2_000) }));
  const chunks = importChunks(rows);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.flat()).toEqual(rows);
  for (const chunk of chunks) expect(bytes(chunk)).toBeLessThan(1024 * 1024);
});

test('a row too large for one request goes alone', () => {
  const rows = ['a', 'b'.repeat(CHUNK.bytes + 1), 'c'];
  expect(importChunks(rows).map((chunk) => chunk.length)).toEqual([1, 1, 1]);
  expect(importChunks([])).toEqual([]);
});
