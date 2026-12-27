import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/notes';
import { en as enText, vi as viText } from '../src/ui/app/texts/text';
import {
  foundKey,
  rowsOf,
  shouldFocusAfterClose,
  whenOf,
} from '../src/ui/routes/own-notes/rows';

const row = (id: string, archived = 0) => ({
  id,
  name: id,
  line: `line ${id}`,
  archived,
  changed_at: 5,
});

test('each list has its own notes', () => {
  const all = [row('a'), row('b', 1)];
  expect(rowsOf(all, 'inbox').map(({ id }) => id)).toEqual(['a']);
  expect(rowsOf(all, 'archive').map(({ id }) => id)).toEqual(['b']);
});
test('a search looks in both and says where a note is', () => {
  const found = [
    { id: 'b', name: 'b', line: '' },
    { id: 'old', name: 'old', line: 'x' },
  ];
  expect(rowsOf([row('a'), row('b', 1)], 'inbox', found)).toEqual([
    {
      id: 'b',
      name: 'b',
      line: 'line b',
      archived: 1,
      changed_at: 5,
      elsewhere: true,
    },
    {
      id: 'old',
      name: 'old',
      line: 'x',
      archived: 0,
      changed_at: 0,
      elsewhere: false,
    },
  ]);
});
test('a day is short this year and whole before it', () => {
  const now = new Date(2026, 11, 24, 18).getTime();
  expect(whenOf(new Date(2026, 11, 24, 9, 5).getTime(), 'en', now)).toContain(
    '05'
  );
  expect(whenOf(new Date(2026, 0, 2).getTime(), 'en', now)).toBe('Jan 2');
  expect(whenOf(new Date(2025, 0, 2).getTime(), 'en', now)).toContain('2025');
  expect(whenOf(0, 'en', now)).toBe('');
});
test('closing a note moves focus only when the person closed it or focus was inside it', () => {
  expect(
    shouldFocusAfterClose({ wasInNote: true, byPerson: true, onBody: true })
  ).toBe(true);
  expect(
    shouldFocusAfterClose({ wasInNote: false, byPerson: true, onBody: true })
  ).toBe(true);
  // Typing or navigating outside the note while a save or delete finishes keeps focus there.
  expect(
    shouldFocusAfterClose({ wasInNote: false, byPerson: true, onBody: false })
  ).toBe(false);
  // Vanished on its own (changed elsewhere or after unlock): only move if focus was in the note.
  expect(
    shouldFocusAfterClose({ wasInNote: true, byPerson: false, onBody: true })
  ).toBe(true);
  expect(
    shouldFocusAfterClose({ wasInNote: false, byPerson: false, onBody: true })
  ).toBe(false);
  expect(
    shouldFocusAfterClose({ wasInNote: false, byPerson: false, onBody: false })
  ).toBe(false);
});
test('search counts use singular, plural, empty and capped status keys', () => {
  expect(foundKey(0, 50)).toBe('ownNotes.noMatch');
  expect(foundKey(1, 50)).toBe('ownNotes.foundOne');
  expect(foundKey(2, 50)).toBe('ownNotes.found');
  expect(foundKey(49, 50)).toBe('ownNotes.found');
  expect(foundKey(50, 50)).toBe('ownNotes.mostFound');
  expect(foundKey(51, 50)).toBe('ownNotes.mostFound');
});
test('both languages have the same words and the same places in them', () => {
  for (const [english, vietnamese] of [
    [en, vi],
    [enText, viText],
  ] as [Record<string, string>, Record<string, string>][]) {
    expect(Object.keys(vietnamese)).toEqual(Object.keys(english));
    for (const name of Object.keys(english))
      expect([name, vietnamese[name]!.match(/{\w+}/g)]).toEqual([
        name,
        english[name]!.match(/{\w+}/g),
      ]);
  }
});
