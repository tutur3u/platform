import { describe, expect, test } from 'bun:test';
import { APP_IDS } from '../../src/shared/apps/list';
import { isHidden } from '../../src/shared/apps/native-availability';
import type { BoxFound } from '../../src/shared/search/found';
import { en, vi } from '../src/ui/app/texts/search';
import {
  appsFirst,
  chosenRow,
  sectionsFor,
  whenOf,
} from '../src/ui/routes/search/model';

const one = (kind: string, id: string, more = {}): BoxFound => ({
  ...{ kind, id, name: id, line: '', at: null, isDone: false },
  ...more,
});
const ids = (sections: ReturnType<typeof sectionsFor>) =>
  sections.map(({ app, rows }) => [app, ...rows.map(({ id }) => id)]);

describe('what the box shows', () => {
  test('before anything is typed: the apps, those of the sidebar first', () => {
    const [first, ...more] = sectionsFor('  ', [one('task', '1')], [], 'en');
    expect(more).toEqual([]);
    const expected = APP_IDS.filter((app) => !isHidden(app));
    expect(first?.rows.map((row) => row.app)).toEqual(expected);
    expect(appsFirst(['notes', 'tasks', 'notes']).slice(0, 2)).toEqual([
      'notes',
      'tasks',
    ]);
    expect(appsFirst(['notes']).sort()).toEqual(expected.sort());
  });

  test('the groups keep their order, whatever matches best', () => {
    const typed = 'zzz';
    const some = [one('doc', '1'), one('event', '2'), one('task', '3')];
    const order = [
      ['tasks', 'task-3'],
      ['calendar', 'event-2'],
      ['docs', 'doc-1'],
    ];
    expect(ids(sectionsFor(typed, some, [], 'en'))).toEqual(order);
    expect(ids(sectionsFor(typed, some.toReversed(), [], 'en'))).toEqual(order);
  });

  test('an app is found in both languages, and stands above the entries', () => {
    const [apps, own] = sectionsFor('lich', [one('event', '1')], [], 'vi');
    expect(apps?.rows[0]?.app).toBe('calendar');
    expect(own?.app).toBe('calendar');
  });

  test('the row says if only the app opens', () => {
    const found = [
      one('note', '1'),
      one('contact', '2'),
      one('form', '3'),
      one('cms-entry', '4'),
    ];
    const rows = sectionsFor('zzz', found, [], 'en').flatMap((it) => it.rows);
    expect(rows.map((row) => row.found && [row.app, row.onlyApp])).toEqual([
      ['notes', false],
      ['contacts', false],
      ['forms', false],
      ['cms', false],
    ]);
  });
});

test('tasks, lists and events are opened themselves', () => {
  const found = [one('task', '1'), one('list', '2'), one('event', '3')];
  const rows = sectionsFor('zzz', found, [], 'en').flatMap((it) => it.rows);
  expect(rows.map((row) => row.found && [row.app, row.onlyApp])).toEqual([
    ['tasks', false],
    ['tasks', false],
    ['calendar', false],
  ]);
});

test('late results leave a chosen row alone, and else the first one counts', () => {
  const rows = ['a', 'b', 'c'].map((id) => ({
    ...{ id, app: 'tasks' as const, found: null },
  }));
  expect(chosenRow(rows, 'b', true)).toBe('b');
  expect(chosenRow(rows, 'b', false)).toBe('a');
  expect(chosenRow(rows, 'gone', true)).toBe('a');
  expect(chosenRow([], 'b', true)).toBe('');
});

test('a date is that of this Mac, and a day alone has no time', () => {
  const now = new Date(2026, 11, 26, 9);
  const show = (kind: string, at: number | string, more = {}) =>
    whenOf(one(kind, '1', { at, ...more }), 'en', now);
  expect(show('event', '2026-12-28')).toBe('28 Dec');
  expect(show('event', new Date(2026, 11, 28, 14, 5).getTime())).toContain(
    '14:05'
  );
  const endOfDay = new Date(2026, 11, 29).getTime() - 1;
  expect(show('task', endOfDay)).toBe('28 Dec');
  expect(show('task', endOfDay, { isDone: true })).toBe('');
  expect(show('event', '2027-01-02')).toContain('2027');
  expect(show('event', 'no date')).toBe('');
});

test('both languages have the same places for values', () => {
  const places = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(en) as (keyof typeof en)[])
    expect(places(vi[key])).toEqual(places(en[key]));
});
