import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Collection, StoredRecord } from '../src/db/store';
import { askContext } from '../src/generate/ask-context';
import { evidenceFor } from '../src/retrieval/context';
import { passageText } from '../src/retrieval/document';
import type { Method } from '../src/retrieval/types';
import { collections, english, nearest, vietnamese, type Wanted } from './retrieval-questions';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let records: StoredRecord[];
const ids = new Map<string, string>();
const kinds = new Map<string, Collection>();

beforeAll(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  records = collections.flatMap(({ name, fields, rows }) => {
    const { id } = app.store.createCollection({ name, fields });
    const made = app.store.createRecords(id, Object.values(rows), 'import');
    Object.keys(rows).forEach((key, n) => ids.set(key, made[n]!.id));
    kinds.set(id, app.store.getCollection(id));
    return made;
  });
});
afterAll(() => { app.close(); data.cleanup(); });

type Index = Parameters<typeof nearest>[3];
/** What a model would read for one question. No model is asked, so this scores the search alone. */
function read(wanted: Wanted, n: number, method: Method, index: Index, tokens?: number) {
  const right = ids.get(wanted.record)!;
  const vectors = method === 'classic' || method === 'hybrid' ? nearest(n, right, records.map(({ id }) => id), index) : [];
  const { selected, hits, links } = evidenceFor(app.store, records, wanted.ask, method === 'classic' ? 'hybrid' : method, vectors, { tokens, links: true, whole: method === 'classic', others: records.slice(0, 200) });
  const { lines, numbered } = askContext(app.store, selected, undefined, links, hits);
  return { right, hits, lines, numbered, record: numbered.some(({ id }) => id === right), passage: lines.some((line, at) => numbered[at]?.id === right && line.includes(wanted.holds)) };
}
const questions = [...english, ...vietnamese];
const score = (method: Method, index: Index) => {
  const all = questions.map((wanted, n) => ({ wanted, ...read(wanted, n, method, index) }));
  const sizes = all.map(({ lines }) => lines.join('\n').length).sort((a, b) => a - b);
  const count = (from: number, to: number, part: 'record' | 'passage') => all.slice(from, to).filter((item) => item[part]).length;
  const result = { records: count(0, 40, 'record'), english: count(0, 20, 'passage'), vietnamese: count(20, 40, 'passage'), middle: sizes[20]!, most: sizes.at(-1)! };
  if (process.env.SHOW) console.log(JSON.stringify({ method, index, ...result, missed: all.filter((item) => !item.passage).map((item) => item.wanted.ask) }));
  return result;
};

test('the project looks like a real one, and every question has its passage', () => {
  expect(records).toHaveLength(397);
  const lengths = records.map(({ data }) => JSON.stringify(data).length).sort((a, b) => a - b);
  expect(lengths[198]).toBeLessThan(700);
  expect(lengths.filter((length) => length > 8_000)).toHaveLength(19);
  expect([english.length, vietnamese.length]).toEqual([20, 20]);
  for (const { record, holds } of questions) expect(Object.values(app.store.getRecord(ids.get(record)!).data).join('\n')).toContain(holds);
});

describe('40 questions', () => {
  // A little under what was measured, so that a change that loses answers is noticed.
  for (const [index, found] of [['full', 38], ['partial', 37], ['missing', 35]] as const) {
    test(`Standard, meaning index ${index}`, () => {
      const { records, english, vietnamese, most } = score('classic', index);
      expect(records).toBeGreaterThanOrEqual(found);
      expect(english + vietnamese).toBeGreaterThanOrEqual(35);
      expect(most).toBeLessThanOrEqual(40_000);
    }, 120_000);
    test(`Hybrid, meaning index ${index}`, () => { expect(score('hybrid', index).records).toBeGreaterThanOrEqual(found); }, 120_000);
  }
  test('Exact words and Headings, which use no index', () => {
    for (const method of ['lexical', 'outline'] as const) expect(score(method, 'missing').records).toBeGreaterThanOrEqual(35);
  }, 120_000);
});

test('a long record gives a passage whose place is the place it was cut from', () => {
  const { hits, lines, numbered, right } = read(questions.find(({ record }) => record === 'manual')!, 0, 'classic', 'full');
  const record = app.store.getRecord(right);
  const { passage } = numbered.find(({ id }) => id === right)!;
  const text = passageText(record, kinds.get(record.collectionId)!, passage!);
  expect(text).toBe(hits.get(right)!.excerpt);
  expect(text).toContain('thermocouple is broken');
  expect(text.length).toBeLessThanOrEqual(1_400);
  expect(lines.join('\n').length).toBeLessThan(30_000);
});

test('a model with far more room gets more of a long record, a small one the sizes it was tested with', () => {
  const wanted = questions.find(({ record }) => record === 'manual')!;
  const length = (tokens?: number) => { const { hits, right } = read(wanted, 0, 'classic', 'full', tokens); return hits.get(right)!.excerpt.length; };
  expect(length(8_192)).toBe(length(32_768));
  expect(length()).toBe(length(32_768));
  expect(length(200_000)).toBeGreaterThan(length(32_768) * 1.5);
  expect(length(1_000_000)).toBe(length(200_000));
});

test('chosen records all take part, and one long record alone is given whole', () => {
  const chosen = ['manual', 'long0', 'long1', 'bike'].map((key) => app.store.getRecord(ids.get(key)!));
  const all = evidenceFor(app.store, chosen, 'red lamp', 'hybrid', [], { closed: true, whole: true, others: chosen });
  expect(all.selected).toHaveLength(4);
  // Four share the room, so each may take a quarter of it.
  for (const id of [chosen[0]!.id, chosen[3]!.id]) expect(all.hits.has(id)).toBe(false);
  const more = [...chosen, ...Array.from({ length: 15 }, (_, n) => app.store.getRecord(ids.get(`long${n + 2}`)!))];
  const shared = evidenceFor(app.store, more, 'red lamp', 'hybrid', [], { closed: true, whole: true, others: more });
  expect(shared.selected).toHaveLength(19);
  expect(shared.hits.get(chosen[0]!.id)!.excerpt).toContain('thermocouple is broken');
  expect(shared.hits.has(chosen[3]!.id)).toBe(false);
  const alone = evidenceFor(app.store, [chosen[0]!], 'summarize this', 'hybrid', [], { closed: true, whole: true, others: [chosen[0]!] });
  expect(alone.selected).toHaveLength(1);
  expect(alone.hits.size).toBe(0);
});
