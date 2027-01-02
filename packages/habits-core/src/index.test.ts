import { expect, test } from 'vitest';
import {
  isOff,
  isReached,
  levelOf,
  levelStart,
  markOf,
  planFields,
  type PlannedHabit,
  planOn,
  plantStage,
  pointsOf,
  readPlan,
  shiftDay,
  streakOf,
  weeklyGoal,
  weekStart,
  withPlan,
} from './index';

// A Wednesday.
const today = '2026-07-15';
const back = (days: number) => shiftDay(today, -days);
const logged = (value: number, ...days: string[]) =>
  new Map(days.map((day) => [day, value]));

test('a new goal applies from today and earlier days keep theirs', () => {
  const days = logged(2000, back(1), today);
  const before: PlannedHabit = { goal: 2000 };
  expect(pointsOf(before, days)).toBe(20);
  const raised = withPlan(before, { goal: 3000 }, today);
  expect(planOn(raised, back(1)).goal).toBe(2000);
  expect(planOn(raised, today).goal).toBe(3000);
  expect(pointsOf(raised, days)).toBe(10);
  expect(streakOf(raised, days, today)).toBe(1);
  // A second change on one day keeps one earlier plan, and the first one.
  const again = withPlan(raised, { goal: 500 }, today);
  expect(again.was?.map(({ until, goal }) => [until, goal])).toEqual([
    [back(1), 2000],
  ]);
  const later = withPlan(raised, { goal: 500 }, shiftDay(today, 3));
  expect(later.was?.map(({ until, goal }) => [until, goal])).toEqual([
    [back(1), 2000],
    [shiftDay(today, 2), 3000],
  ]);
  expect(withPlan(raised, { goal: 3000 }, today)).toBe(raised);
});

test('a day off keeps the streak, and a day missed does not', () => {
  const days = logged(10, back(1), back(2), back(4), back(5));
  expect(streakOf({ goal: 10 }, days, today)).toBe(2);
  // Three days back is a Sunday.
  const resting = { goal: 10, rest: [0] };
  expect(isOff(resting, back(3))).toBe(true);
  expect(streakOf(resting, days, today)).toBe(4);
  expect(streakOf({ goal: 10, rest: [1] }, days, today)).toBe(2);
  expect(streakOf(resting, new Map(), today)).toBe(0);
});

test('a pause keeps the streak until the habit is back', () => {
  const habit = { goal: 1, pauses: [{ from: back(3), to: back(1) }] };
  expect(isOff(habit, back(2))).toBe(true);
  expect(isOff(habit, back(1))).toBe(false);
  expect(streakOf(habit, logged(1, back(4), back(1)), today)).toBe(2);
});

test('weeks run from Monday to Sunday, across a year too', () => {
  expect(weekStart('2026-07-13')).toBe('2026-07-13');
  expect(weekStart('2026-07-19')).toBe('2026-07-13');
  expect(weekStart('2027-01-01')).toBe('2026-12-28');
});

test('a weekly goal earns once, and days of two weeks do not add up', () => {
  const monday = shiftDay(weekStart(today), -7);
  const on = (...days: number[]) =>
    pointsOf(
      { goal: 1 },
      logged(3, ...days.map((day) => shiftDay(monday, day)))
    );
  expect(on(0, 1, 2, 3)).toBe(40);
  expect(on(0, 1, 2, 3, 4)).toBe(70);
  expect(on(0, 1, 2, 3, 4, 5)).toBe(80);
  expect(on(2, 3, 4, 5, 7)).toBe(50);
});

test('days off lower the usual weekly goal, and a past week keeps its own', () => {
  const rested = withPlan({ goal: 1 }, { goal: 1, rest: [0, 2, 6] }, today);
  const monday = weekStart(today);
  expect(weeklyGoal(rested, monday)).toBe(4);
  expect(weeklyGoal(rested, shiftDay(monday, -7))).toBe(5);
  expect(weeklyGoal({ goal: 1, weekly: 2 }, monday)).toBe(2);
});

test('a day is reached, begun, off or empty', () => {
  const habit = { goal: 10, rest: [3] };
  expect(markOf(habit, today, 10)).toBe('reached');
  expect(markOf(habit, today, 3)).toBe('begun');
  expect(markOf(habit, today)).toBe('off');
  expect(markOf(habit, back(1))).toBe('empty');
});

test('impossible values reach no goal', () => {
  expect(isReached({ goal: 0 }, today, 5)).toBe(false);
  expect(isReached({ goal: 1 }, today, Number.NaN)).toBe(false);
  expect(isReached({ goal: 1, damaged: true }, today, 5)).toBe(false);
  expect(isReached({ goal: 2, exact: true }, today, 3)).toBe(false);
  expect(isReached({ goal: 2, exact: true }, today, 2)).toBe(true);
});

test('levels and plants grow at fixed steps', () => {
  expect([1, 2, 3, 4, 5].map(levelStart)).toEqual([0, 50, 150, 300, 500]);
  expect([0, 49, 50, 149, 150, 690].map(levelOf)).toEqual([1, 1, 2, 2, 3, 5]);
  expect([0, 1, 2, 3, 7, 14, 29, 30].map(plantStage)).toEqual([
    0, 1, 1, 2, 3, 4, 4, 5,
  ]);
});

test('a plan survives the way to the server and back', () => {
  const habit: PlannedHabit = {
    goal: 1000,
    rest: [0, 6],
    weekly: 4,
    was: [
      { until: '2026-03-01', goal: 2000, rest: undefined, weekly: undefined },
      { until: '2026-07-14', goal: 1500, rest: [0], weekly: 6 },
    ],
    pauses: [
      { from: '2026-04-01', to: '2026-04-10' },
      { from: '2026-07-15', to: undefined },
    ],
  };
  const fields = planFields(habit);
  expect(fields).toEqual({
    weekly_days: 4,
    rest_days: [0, 6],
    plan_history: {
      v: 1,
      was: [
        [2251, 2000, 0, 0],
        [2386, 1500, 1, 6],
      ],
      pauses: [
        [2282, 2291],
        [2387, 0],
      ],
    },
  });
  expect(readPlan(1000, JSON.parse(JSON.stringify(fields)))).toEqual(habit);
});

test('a habit without a plan writes and reads as the usual one', () => {
  expect(planFields({ goal: 3 })).toEqual({
    weekly_days: null,
    rest_days: [],
    plan_history: {},
  });
  // Older servers leave all of it out.
  for (const fields of [{}, planFields({ goal: 3 })]) {
    const habit = readPlan(3, fields);
    expect(weeklyGoal(habit, weekStart(today))).toBe(5);
    expect(isOff(habit, today)).toBe(false);
  }
});

test('what the server could not have sent is left out', () => {
  const habit = readPlan(3, {
    weekly_days: 9,
    rest_days: [0, 1, 2, 3, 4, 5, 6],
    plan_history: {
      v: 1,
      was: [
        [-1, 5, 0, 0],
        ['x', 5, 0, 0],
        [10, 0, 0, 0],
        null,
        [10, 4, 900, 8],
      ],
      pauses: [[3], 'x'],
    },
  });
  expect(habit).toEqual({
    goal: 3,
    rest: undefined,
    weekly: undefined,
    was: [{ until: '2020-01-11', goal: 4, rest: undefined, weekly: undefined }],
    pauses: [],
  });
  const later = { plan_history: { v: 2, was: [[10, 4, 0, 0]] } };
  expect(readPlan(3, later).was).toEqual([]);
});
