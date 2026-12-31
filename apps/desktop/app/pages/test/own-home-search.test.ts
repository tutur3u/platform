import { expect, test } from 'bun:test';
import type { HomePart, HomeState } from '../../src/shared/home';
import { searchedIn } from '../src/ui/routes/own-home/search';
import {
  isUnasked,
  neededBy,
  whyNothing,
} from '../src/ui/routes/own-home/widget';

const none: HomePart<never> = {
  status: 'known',
  rows: [],
  total: 0,
  isOld: false,
};
const ACCOUNT: HomeState = {
  ...{ layoutSession: 'current', person: '', workspace: 'Garden Team' },
  ...{ agenda: none, tasks: none, recent: none, unread: null },
};

test('the search of an account says what it looks through', () => {
  expect(searchedIn(ACCOUNT)).toEqual(['ownHome.findWhere']);
  // Never "nothing found" alone while some tasks did not come.
  expect(searchedIn({ ...ACCOUNT, isPart: true })).toEqual([
    'ownHome.findPart',
    'ownHome.findWhere',
  ]);
  // A calendar that this person may not see is not searched.
  for (const status of ['denied', 'elsewhere'] as const)
    expect(searchedIn({ ...ACCOUNT, agenda: { status } })).toEqual([
      'ownHome.findTasks',
    ]);
  // One that did not come is missing, and the page says so.
  expect(searchedIn({ ...ACCOUNT, agenda: { status: 'failed' } })).toEqual([
    'ownHome.eventsNotLoaded',
    'ownHome.findTasks',
  ]);
  const here = {} as HomeState['here'];
  expect(searchedIn({ ...ACCOUNT, here })).toEqual([]);
});

test('due tasks are not drawn when some of them did not come', () => {
  const state = { ...ACCOUNT, finished: none, dues: [] };
  expect(whyNothing(state, 'tasks-today')).toBeNull();
  const isPart = { ...state, isPart: true };
  expect(whyNothing(isPart, 'tasks-today')).toBe('many');
  const others = (why: 'loading' | 'failed') =>
    whyNothing({ ...isPart, others: why }, 'tasks-today');
  expect(others('loading')).toBe('ownHome.loading');
  expect(others('failed')).toBe('ownHome.tasksNotLoaded');
  // The others draw finished tasks only, and those are all there.
  expect(whyNothing(isPart, 'tasks-week')).toBeNull();
  expect(whyNothing(isPart, 'tasks-map')).toBeNull();
});

test('what a widget needs is asked for until Home knows of it', () => {
  const all = ['tasks-today', 'tasks-week', 'week-ahead', 'day-line'] as const;
  const needed = neededBy(all);
  expect(needed).toEqual(['finished', 'week', 'open']);
  expect(neededBy(['tasks-map'])).toEqual(['finished']);
  expect(neededBy(['day-line'])).toEqual([]);
  expect(isUnasked(ACCOUNT, needed)).toBe(true);
  // On its way, or failed: Home has heard it, and asks by itself.
  const finished = { status: 'loading' } as const;
  expect(isUnasked({ ...ACCOUNT, finished }, needed)).toBe(true);
  const week = { status: 'failed' } as const;
  expect(isUnasked({ ...ACCOUNT, finished, week }, needed)).toBe(false);
});
