import { expect, test } from 'bun:test';
import {
  NOT_IN_SIDE_TEXT,
  SIDE_LIMITS,
  type SideRow,
  searchWords,
} from '../../src/shared/side/list';
import { plainList } from '../src/ui/app/side';

const rowOf = (row: Partial<SideRow>) =>
  plainList({
    app: 'notes',
    name: 'Notes',
    groups: [{ id: 'today', rows: [{ id: 'a', text: 'a', ...row }] }],
  }).groups[0]?.rows[0];

test('a title keeps its words but no control characters', () => {
  const text = rowOf({ text: ' Mua\n\tsữa \u202eabc\u2028 ' })?.text;
  expect(text).toBe('Mua sữa abc');
});
test('a long title is cut and never in the middle of a character', () => {
  const text = rowOf({ text: `${'a'.repeat(198)}😀 more` })?.text ?? '';
  expect(text).toBe(`${'a'.repeat(198)}…`);
  expect(text.length).toBeLessThanOrEqual(SIDE_LIMITS.text);
  expect(NOT_IN_SIDE_TEXT.test(text)).toBe(false);
});
test('two initials stay two, also with accents typed apart', () => {
  expect(rowOf({ initials: 'Ễn'.normalize('NFD') })?.initials).toBe('Ễn');
  expect(rowOf({ initials: 'ABC' })?.initials).toBe('AB');
});
test('a text of which nothing is left is never sent empty', () => {
  const row = rowOf({
    text: '\u202e\n',
    line: '\u200e',
    initials: '\n',
    end: { shown: ' ', said: '\u0000' },
  });
  expect(row?.text).toBe('…');
  expect([row?.line, row?.initials, row?.end?.shown]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(row?.end?.said).toBe('…');
});
test('the words of a search come back as the sidebar sent them', () => {
  for (const typed of [' two  words ', 'one\ntwo', `${'a'.repeat(199)}😀`]) {
    const answers = searchWords(typed);
    const { search } = plainList({
      app: 'notes',
      name: 'Notes',
      search: { label: 'Search\nnotes', answers },
      groups: [],
    });
    expect(search).toEqual({ label: 'Search notes', answers });
    expect(NOT_IN_SIDE_TEXT.test(answers)).toBe(false);
  }
  expect(searchWords(' two  words ')).toBe(' two  words ');
  expect(rowOf({ id: 'x  y' })?.id).toBe('x  y');
});
test('the longest list there can be is still taken', () => {
  const long = 'ế'.repeat(300);
  const list = (rows: number) =>
    plainList({
      app: 'notes',
      name: 'Notes',
      groups: [
        {
          id: 'today',
          rows: Array.from({ length: rows }, () => ({
            id: crypto.randomUUID(),
            text: long,
            line: long,
            end: { shown: long, said: long },
            menu: 'archived',
          })),
        },
      ],
    });
  const bytes = (rows: number) =>
    new TextEncoder().encode(JSON.stringify(list(rows))).length;
  expect(bytes(SIDE_LIMITS.rows)).toBeLessThanOrEqual(SIDE_LIMITS.bytes);
  expect(list(SIDE_LIMITS.rows).groups[0]?.rows).toHaveLength(SIDE_LIMITS.rows);
  // Only then: a list of the usual size keeps its texts.
  expect(list(10).groups[0]?.rows[0]?.text).toHaveLength(SIDE_LIMITS.text);
});
