import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sideListOf } from '../src/main/side/check.ts';
import type { ListedEvent } from '../src/page/api.ts';
import { aheadOf, calendarSide } from '../src/page/nextdays.ts';
import { textFor } from '../src/page/text.ts';

// Wednesday 30 December 2026, a little before midnight.
const NOW = new Date(2026, 11, 30, 23, 59);
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes).getTime();
const event = (id: string, more: Partial<ListedEvent>): ListedEvent =>
  ({
    ...{ id, title: `Title ${id}`, colour: 'BLUE', location: 'Room 4' },
    ...{ first: null, last: null, start: null, end: null },
    ...more,
  }) as ListedEvent;
const timed = (id: string, start: number, end: number) =>
  event(id, { start, end });
const whole = (id: string, first: string, last = first) =>
  event(id, { first, last });

const side = (
  events: ListedEvent[] | null,
  now = NOW,
  language: 'en' | 'vi' = 'en'
) =>
  calendarSide({ events, open: null }, { t: textFor(language), language, now });
const shown = (list: ReturnType<typeof side>) =>
  list.groups.map(({ text, rows }) => [text, ...rows.map(({ id }) => id)]);
const endsOf = (list: ReturnType<typeof side>) =>
  list.groups.flatMap(({ rows }) => rows.map(({ end }) => end));

const EVENTS = [
  timed('late', at(30, 12), at(30, 13)),
  timed('early', at(30, 9, 30), at(30, 10)),
  whole('trip', '2026-12-28', '2027-01-02'),
  timed('dinner', at(31, 18, 30), at(31, 20)),
  whole('new-year', '2027-01-01'),
];

test('the days have names, and those without an event are left out', () => {
  assert.deepEqual(shown(side(EVENTS)), [
    ['Today', 'trip', 'early', 'late'],
    ['Tomorrow', 'dinner'],
    ['Fri 1 Jan 2027', 'new-year'],
  ]);
});

test('two minutes later it is the next day, with the same events', () => {
  assert.deepEqual(shown(side(EVENTS, new Date(2026, 11, 31, 0, 1))), [
    ['Today', 'trip', 'dinner'],
    ['Tomorrow', 'new-year'],
  ]);
});

test('the store is asked for seven days from today, whatever the hour', () => {
  assert.deepEqual(aheadOf(NOW), {
    from: at(30, 0),
    to: new Date(2027, 0, 6).getTime(),
    first: '2026-12-30',
    last: '2027-01-05',
  });
});

test('the time is said in whole words, with its day', () => {
  assert.deepEqual(endsOf(side([timed('a', at(31, 18, 30), at(31, 20))])), [
    { shown: '18:30', said: 'Tomorrow, 18:30–20:00' },
  ]);
  assert.deepEqual(endsOf(side([whole('b', '2026-12-30')])), [
    { shown: 'All day', said: 'Today, All day' },
  ]);
});

test('an event since last night shows when it ends', () => {
  const night = [timed('night', at(29, 22), at(30, 2))];
  assert.deepEqual(endsOf(side(night)), [
    { shown: '–02:00', said: 'Tue 29 Dec 22:00 – Today 02:00' },
  ]);
});

test('an event until midnight does not stand on the day after', () => {
  const event = [timed('a', at(30, 22), at(31, 0))];
  assert.deepEqual(shown(side(event)), [['Today', 'a']]);
  assert.deepEqual(shown(side(event, new Date(2026, 11, 31, 0, 1))), []);
});

test('being read, empty and without a title are different things', () => {
  const [reading, empty] = [side(null), side([])];
  assert.deepEqual([reading.isLoading, reading.message], [true, undefined]);
  assert.equal(empty.isLoading, false);
  assert.equal(empty.message?.text, 'Nothing planned in the next 7 days.');
  const bare = side([{ ...whole('a', '2026-12-30'), title: ' ' }]);
  assert.equal(bare.groups[0]?.rows[0]?.text, 'No title');
});

test('the main process takes it in both languages, without the place', () => {
  for (const language of ['en', 'vi'] as const) {
    const list = side(EVENTS, NOW, language);
    assert.ok(sideListOf(list, 'calendar'));
    assert.equal(sideListOf(list, 'tasks'), null);
    assert.doesNotMatch(JSON.stringify(list), /Room 4/);
  }
});

test('no row has a menu, whose dots would hide the time', () => {
  const rows = side(EVENTS).groups.flatMap(({ rows }) => rows);
  assert.ok(rows.every(({ menu }) => menu === undefined));
});
