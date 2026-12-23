import { expect, test } from 'bun:test';
import type { StoredRecord } from '../src/db/store';
import { searchPool } from '../src/retrieval/pool';

const record = (id: string, body: string): StoredRecord => ({ id, collectionId: 'notes', data: { body }, synthetic: false, createdAt: 1, updatedAt: 1 } as unknown as StoredRecord);
const newer = Array.from({ length: 1_500 }, (_, n) => record(`new${n}`, `Shopping list ${n}: rice, tea and soap.`));
const has = (question: string, old: string, all = newer) => searchPool(question, [], [...all, record('old', old)]).some(({ id }) => id === 'old');

test('the old record is found however its words, names and dates are written', () => {
  for (const [question, old] of [
    ['which berry jam', 'Berries for the jam'], ['who is firing the kiln', 'Fired the kiln on Monday'], ['OBrien phone', "Call O'Brien back"],
    ['nhiet do lo nung', 'Nhiệt độ lò nung là 900'], ['thuỷ tinh', 'Bình thủy tinh'], ['what happened on 3 May 2025', 'Visit 2025-05-03'],
    ['who paid 1,200,000', 'Paid 1200000 to the baker'], ['room B', 'Keys of room B'],
  ] as const) expect([question, has(question, old)]).toEqual([question, true]);
});

test('a rare word goes before words that many newer records share', () => {
  const common = Array.from({ length: 1_500 }, (_, n) => record(`new${n}`, `Weekly report of the workshop, number ${n}`));
  expect(has('weekly report of the workshop about the samovar', 'The samovar was sold', common)).toBe(true);
});

test('a small project is read whole and in its order, and a large one stays inside the limits', () => {
  const small = newer.slice(0, 900);
  expect(searchPool('rice', [small[5]!], small).map(({ id }) => id)).toEqual(['new5', ...small.filter((_, n) => n !== 5).map(({ id }) => id)]);
  expect(searchPool('rice', [], newer)).toHaveLength(1_000);
  // With the characters shared by all, only the first tenth of each of these would be read.
  const long = Array.from({ length: 900 }, (_, n) => record(`long${n}`, `Log ${n}. ${'The crew checked the ropes. '.repeat(700)}`));
  const pool = searchPool('where is the samovar', [], [...long, record('old', `${'The crew checked the ropes. '.repeat(700)} The samovar is in the attic.`)]);
  expect(pool[0]!.id).toBe('old');
  expect(pool.length).toBeLessThan(150);
});

test('20,000 records and a question full of signs take little time', () => {
  const all = Array.from({ length: 20_000 }, (_, n) => record(`n${n}`, `Note ${n} of 3 May 2025: ${'rice, tea and soap. '.repeat(20)}`));
  const started = performance.now();
  searchPool(`${"a'-".repeat(600)} 3 May 2025 1,200,000`, [], all);
  expect(performance.now() - started).toBeLessThan(5_000);
});
