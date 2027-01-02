import {
  habitQuickAmounts,
  habitTotalWaiting,
  parseHabitTracker,
} from '../src/logic/habits';
import { field, HabitsServer } from './habits-server';

const tracker = (extra: object = {}) =>
  parseHabitTracker(new HabitsServer().habit('focus', extra));

test.each([
  ['the usual steps', { quick_add_values: [5, 10, 15, 20] }, [5, 10, 15]],
  ['each step once, above zero', { quick_add_values: [5, 5, 0, -1] }, [5]],
  [
    'one, for a counter without steps',
    { composer_mode: 'quick_increment' },
    [1],
  ],
  ['nothing without steps', {}, []],
  [
    'nothing for one entry a day',
    { quick_add_values: [5], tracking_mode: 'daily_summary' },
    [],
  ],
  [
    'nothing when more has to be said',
    {
      quick_add_values: [5],
      input_schema: [field('value'), field('place', 'text')],
    },
    [],
  ],
])('offers %s', (_, extra, amounts) => {
  expect(habitQuickAmounts(tracker(extra))).toEqual(amounts);
});

test('minutes add up like any other number', () => {
  const focus = tracker({
    quick_add_values: [25],
    input_schema: [field('value', 'duration', { unit: 'min' })],
  });
  expect(habitQuickAmounts(focus)).toEqual([25]);
  const minutes = (entryDate: string, value: number) => ({
    entryDate,
    values: { value },
    note: null,
    tags: [],
  });
  expect(
    habitTotalWaiting(
      focus,
      10,
      [
        minutes('2026-06-10', 25),
        minutes('2026-06-10', 5),
        // Another day stays out of today's total.
        minutes('2026-06-09', 100),
      ],
      { now: new Date('2026-06-10T05:00:00Z'), timeZone: 'Asia/Ho_Chi_Minh' }
    )
  ).toBe(40);
});
