import { amountText, progressText } from '../src/connected/habits/day/amounts';
import { KeptEntries, type NewWaitingEntry } from '../src/data/kept-entries';
import {
  canTimeHabit,
  dayTotals,
  gardenOf,
  parseHabitEntry,
  parseHabitTracker,
  timedDays,
} from '../src/logic/habits';
import { field, HabitsServer, ME, OTHER, WS } from './habits-server';
import { FakeEntry } from './kept-entry';

const VN = 'Asia/Ho_Chi_Minh';
const at = (time: string) => new Date(`2026-06-${time}Z`);
const TIMER = { habitId: 'guitar', startedAt: '2026-06-10T05:00:00.000Z' };
const tracker = (extra: object) =>
  parseHabitTracker(new HabitsServer().habit('one', extra));
const inUnit = (unit: string, type = 'number') => ({
  quick_add_values: [10],
  input_schema: [field('value', type, { unit })],
});

test.each([
  ['less than a minute', '10T05:00:00', '10T05:00:59', []],
  ['one day', '10T05:00:00', '10T05:20:40', [['2026-06-10', 20]]],
  [
    'two days, no minute lost',
    '10T16:58:30',
    '10T17:03:30',
    [
      ['2026-06-10', 1],
      ['2026-06-11', 4],
    ],
  ],
  ['a clock that went back', '10T05:00:00', '10T04:00:00', []],
])('a timer measures %s', (_, from, to, days) => {
  expect(
    timedDays(at(from), at(to), VN).map(({ day, minutes }) => [day, minutes])
  ).toEqual(days);
});

test.each([
  ['a duration in minutes', inUnit('min', 'duration'), true],
  ['a duration in hours', inUnit('h', 'duration'), false],
  ['a number of glasses', inUnit('glasses'), false],
  ['sleep', { ...inUnit('min', 'duration'), icon: 'Moon' }, false],
])('a timer for %s', (_, extra, can) => {
  expect(canTimeHabit(tracker(extra))).toBe(can);
});

test.each([
  ['ml', 'number', 500, 2000, '500 ml', '500 ml / 2 L'],
  ['ml', 'number', 1500, 2000, '1.5 L', '1.5 / 2 L'],
  ['glasses', 'number', 3, 8, '3 glasses', '3 / 8 glasses'],
  ['min', 'duration', 90, 120, '1 h 30 min', '1 h 30 min / 2 h'],
  ['min', 'duration', 90, 150, '1 h 30 min', '1 h 30 min / 2 h 30 min'],
  ['', 'number', 2, 3, '2', '2 / 3'],
])('%s as a %s: %d of %d', (unit, type, value, goal, amount, progress) => {
  const habit = tracker(inUnit(unit, type));
  expect(amountText(habit, value, 'en')).toBe(amount);
  expect(progressText(habit, value, goal, 'en')).toBe(progress);
});

test('a habit by the week counts each reached week in the garden', () => {
  const server = new HabitsServer();
  const habit = parseHabitTracker(
    server.habit('runs', { target_period: 'weekly', target_value: 3 })
  );
  for (const day of ['01', '03', '05', '09']) {
    server.entry('runs', `2026-06-${day}`, 1);
  }
  const days = dayTotals(habit, server.entries.map(parseHabitEntry));
  expect(gardenOf(habit, days)).toEqual({ points: 20, reached: 1 });
});

describe('a timer that is kept on the phone', () => {
  const entry: NewWaitingEntry = {
    key: 'k-1',
    habitId: 'guitar',
    content: {
      entryDate: '2026-06-10',
      values: { value: 12 },
      note: null,
      tags: [],
    },
    loggedAt: TIMER.startedAt,
  };

  test('belongs to one person and one workspace', async () => {
    const phone = new FakeEntry();
    const kept = new KeptEntries(phone);
    await kept.for(ME, WS).setTimer(TIMER);
    expect(await kept.for(ME, 'ws-2').timer()).toBeNull();
    expect(await new KeptEntries(phone).for(ME, WS).timer()).toEqual(TIMER);
    expect(await kept.unsaved(ME)).toEqual(['habitsTimerKept']);

    kept.openFor(OTHER);
    expect(await kept.for(OTHER, WS).timer()).toBeNull();
    kept.openFor(ME);
    expect(await kept.for(ME, WS).timer()).toEqual(TIMER);
  });

  test('ends together with what it measured, or not at all', async () => {
    const phone = new FakeEntry();
    const own = new KeptEntries(phone).for(ME, WS);
    await own.setTimer(TIMER);
    phone.broken = true;
    await expect(own.finishTimer([entry])).rejects.toThrow();
    phone.broken = false;
    expect(await own.timer()).toEqual(TIMER);
    expect(await own.read()).toEqual([]);
    await own.finishTimer([entry]);
    expect(await own.timer()).toBeNull();
    expect(await own.read()).toEqual([
      {
        ...entry,
        id: entry.key,
        stopped: null,
        checking: false,
        sent: [],
        undone: false,
      },
    ]);
  });
});
