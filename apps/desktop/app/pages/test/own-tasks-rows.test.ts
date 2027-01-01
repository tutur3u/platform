import { expect, test } from 'bun:test';
import type { List, TaskRow } from '../src/ui/routes/own-tasks/calls';
import {
  colourOf,
  firstList,
  grouped,
  shownLists,
} from '../src/ui/routes/own-tasks/rows';

const now = new Date(2026, 11, 30, 12, 0);
const at = (day: number, hour = 23) => new Date(2026, 11, day, hour).getTime();
const task = (id: string, end: number | null, list = 'a'): TaskRow => ({
  ...{ id, end, list, name: id, priority: null, start: null, completed: null },
});
const list = (id: string, status: string, open = 0): List => ({
  ...{ id, status, open, name: id, colour: 'BLUE' },
});

test('groups by when a task is due, and leaves out what is empty', () => {
  const rows = [
    task('late', at(29)),
    task('earlier today', at(30, 9)),
    task('today', at(30)),
    task('none', null),
    task('review', at(1), 'r'),
  ];
  const groups = grouped(rows, now, (row) => row.list !== 'r');
  expect(groups.map(([name, some]) => [name, some.map(({ id }) => id)])).toEqual(
    [
      ['late', ['late', 'earlier today']],
      ['today', ['today']],
      ['noDate', ['none']],
      ['inReview', ['review']],
    ]
  );
});

test('a done list shows only while it has something, or is open', () => {
  const lists = [list('a', 'active'), list('d', 'done'), list('c', 'closed', 2)];
  const ids = (chosen: string) => shownLists(lists, chosen).map(({ id }) => id);
  expect(ids('open')).toEqual(['a', 'c']);
  expect(ids('d')).toEqual(['a', 'd', 'c']);
});

test('a new task goes to the first list that is not done', () => {
  expect(firstList([list('d', 'done'), list('a', 'active')])?.id).toBe('a');
  expect(firstList([list('d', 'done')])?.id).toBe('d');
  expect(firstList([])).toBeUndefined();
});

test('a colour that the sidebar does not have becomes the nearest', () => {
  expect(['CYAN', 'RED', 'SOMETHING'].map(colourOf)).toEqual([
    'blue',
    'red',
    'gray',
  ]);
});
