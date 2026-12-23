import { expect, test } from 'bun:test';
import { birthdaysIn, parseBirthday, saysBirthday } from '../src/domain/birthday';
import { plainTitle } from '../src/domain/repeat-rhythm';
import { readRepeat, repeatsIn } from '../src/domain/repeat-words';
import { fold } from '../src/domain/words';
import { around, rank, readQuery } from '../src/find/match';
import { extractLearning } from '../src/learning/extract';
import { parseModelReply } from '../src/learning/model-extract';
import { prepare } from '../src/retrieval/rank';

/** One letter under thousands of marks of two kinds, which plain `normalize` sorts for seconds. */
const hostile = (marks: number) => `a${'\u0301\u0323'.repeat(marks / 2)}`;

test('a letter with thousands of marks does not stop any reader of text', () => {
  const text = `${hostile(60_000)} harbour`;
  const readers: Record<string, () => unknown> = {
    fold: () => fold(text), query: () => readQuery(text), rank: () => rank(readQuery('harbour'), text, text),
    birthday: () => [parseBirthday(text), saysBirthday(text), birthdaysIn(text, 2026)],
    rhythm: () => plainTitle(text), repeats: () => [repeatsIn(text, '2026-10-05'), readRepeat(text, '2026-10-05')],
    learning: () => extractLearning(text, [], () => false), model: () => parseModelReply('{"facts":[]}', text, [{ id: 'a', title: text }] as never, () => false),
    question: () => prepare([{ id: 'a', title: 'Harbour', text: 'Harbour' }])(text, 'hybrid', 1),
    records: () => prepare([{ id: 'a', title: '', text }])('harbour', 'hybrid', 1),
  };
  const slow = Object.entries(readers).filter(([, read]) => {
    const started = performance.now();
    read();
    return performance.now() - started > 1_000;
  });
  expect(slow.map(([name]) => name)).toEqual([]);
}, 120_000);

test('places found in a text with such letters are places in the text as it was written', () => {
  const text = `${hostile(3_000)}\n\n# Lease\nIt ends on Friday.`;
  for (const method of ['lexical', 'outline', 'hybrid'] as const) {
    const [hit] = prepare([{ id: 'a', title: '', text }])('when does the lease end', method, 1);
    expect(hit!.excerpt).toBe(text.slice(hit!.start, hit!.end));
    expect(hit!.excerpt).toContain('It ends on Friday.');
  }
  expect(around(text.replace(/\n/g, ' '), readQuery('friday'))).toContain('It ends on Friday.');
});
