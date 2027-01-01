import { expect, test } from 'bun:test';
import { en } from '../src/ui/app/texts/notes';
import type { useI18n } from '../src/ui/i18n';
import { type InSide, sideOf } from '../src/ui/routes/own-notes/side-list';

const words: Record<string, string> = en;
const t: ReturnType<typeof useI18n>['t'] = (key, values = {}) =>
  (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
const NOW = new Date(2026, 11, 26, 9).getTime();
const at = (day: number, hour: number) =>
  new Date(2026, 11, day, hour).getTime();
const row = (id: string, changed_at: number, archived = 0) => ({
  id,
  name: id,
  line: '',
  archived,
  changed_at,
});
const all = [
  row('now', at(26, 8)),
  row('midnight', at(26, 0)),
  row('late', at(25, 23)),
  row('old', at(24, 23)),
  row('away', at(26, 7), 1),
];
const list = (more: Partial<InSide> = {}) =>
  sideOf(
    { all, answers: '', clears: 0, isArchiveOpen: false, ...more },
    { t, language: 'en' },
    NOW
  );
const shown = (more?: Partial<InSide>) =>
  list(more).groups.map(({ id, rows }) => [id, ...rows.map((it) => it.id)]);

test('read-only lists keep the archive and search without editing actions', () => {
  const side = list({ readOnly: true, isArchiveOpen: true });
  expect(side.search).toBeDefined();
  expect(side.create).toBeUndefined();
  expect(side.menus).toBeUndefined();
  expect(side.groups.at(-1)?.id).toBe('archive');
  for (const group of side.groups)
    for (const row of group.rows) expect(row.menu).toBeUndefined();
});

test('notes stand by day, and the archive is folded', () => {
  expect(shown()).toEqual([
    ['today', 'now', 'midnight'],
    ['yesterday', 'late'],
    ['earlier', 'old'],
    ['archive'],
  ]);
  const archive = list().groups.at(-1);
  expect(archive?.isFolded).toBe(true);
  expect(archive?.end).toEqual({ shown: '1', said: '1 note' });
  expect(shown({ isArchiveOpen: true }).at(-1)).toEqual(['archive', 'away']);
});
test('a search shows one list and says what is in the archive', () => {
  const found = [
    { id: 'away', name: 'away', line: '' },
    { id: 'old', name: 'old', line: '' },
  ];
  const { groups, message } = list({ found, answers: 'a' });
  expect(groups.map(({ id }) => id)).toEqual(['found']);
  expect(groups[0]?.rows.map(({ end }) => end?.shown)).toEqual([
    'Archive',
    'Dec 24',
  ]);
  expect(message).toBeUndefined();
  expect(list({ found: [], answers: 'z' }).message?.text).toBe('No note found');
});
test('loading, empty and not read are three different things', () => {
  expect(list({ all: undefined }).isLoading).toBe(true);
  const empty = list({ all: [] });
  expect([empty.isLoading, empty.message?.isFault]).toEqual([false, undefined]);
  const fault = list({ all: undefined, fault: 'No.' });
  expect(fault.isLoading).toBe(false);
  expect(fault.message?.action?.id).toBe('again');
  expect(list({ readOnly: true, fault: 'Stopped' }).message?.action).toBeUndefined();
  expect(list({ readOnly: true, all: [row('away', at(24, 9), 1)] }).message?.text)
    .toBe('No notes in the inbox.');
});
test('each row has the menu for where it is, with one Delete', () => {
  const { groups, menus = {} } = list({ isArchiveOpen: true });
  for (const { id, rows } of groups)
    for (const { menu } of rows)
      expect(menu).toBe(id === 'archive' ? 'archived' : 'note');
  for (const actions of Object.values(menus))
    expect(actions.filter(({ isDelete }) => isDelete)).toHaveLength(1);
  expect(menus.note?.[0]?.id).toBe('archive');
  expect(menus.archived?.[0]?.id).toBe('restore');
});
test('a title nobody could see is an untitled note', () => {
  const odd = { ...row('odd', at(26, 8)), name: '\u202e\u200f' };
  expect(list({ all: [odd] }).groups[0]?.rows[0]?.text).toBe('Untitled note');
});
