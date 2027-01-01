import {
  type DayTotals,
  isReached,
  type PlannedHabit,
  pointsOf,
  reachedWeeks,
  WEEK_POINTS,
  weekStart,
} from '@tuturuuu/habits-core';
import { parseDateKey } from '../shared/zonedTime';
import { aggregateHabitPeriodEntries } from './evaluation';
import type { HabitEntry, HabitTracker } from './types';

/** The goal of a habit over time. Without a known history it was always this. */
export const planOf = ({
  plan,
  targetValue,
  targetOperator,
}: HabitTracker): PlannedHabit =>
  plan ?? { goal: targetValue, exact: targetOperator === 'eq' };

/** What was logged on each day that has an entry. */
export function dayTotals(
  tracker: HabitTracker,
  entries: readonly HabitEntry[]
): Map<string, number> {
  const byDay = new Map<string, HabitEntry[]>();
  for (const entry of entries) {
    const day = byDay.get(entry.entryDate);
    if (day) day.push(entry);
    else byDay.set(entry.entryDate, [entry]);
  }
  const totals = new Map<string, number>();
  for (const [key, listed] of byDay) {
    const date = parseDateKey(key);
    if (!date) continue;
    totals.set(
      key,
      aggregateHabitPeriodEntries(tracker, listed, date, date).total
    );
  }
  return totals;
}

/** The entry that undoing takes back: the last one of the day. */
export function lastEntryOn(
  entries: readonly HabitEntry[],
  day: string
): HabitEntry | undefined {
  const at = ({ occurredAt, createdAt }: HabitEntry) =>
    Date.parse(occurredAt ?? createdAt) || 0;
  return entries
    .filter(({ entryDate }) => entryDate === day)
    .reduce<HabitEntry | undefined>(
      (last, entry) => (last && at(last) > at(entry) ? last : entry),
      undefined
    );
}

/**
 * What a habit adds to the garden. One that is counted by the week has no goal
 * for a day, so each of its weeks counts as a weekly goal.
 */
export function gardenOf(
  tracker: HabitTracker,
  days: DayTotals
): { readonly points: number; readonly reached: number } {
  const habit = planOf(tracker);
  if (tracker.targetPeriod === 'daily') {
    const weeks = [...reachedWeeks(habit, days).values()];
    return {
      points: pointsOf(habit, days),
      reached: weeks.reduce((sum, count) => sum + count, 0),
    };
  }
  const weeks = new Map<string, number>();
  for (const [day, value] of days) {
    const monday = weekStart(day);
    const before = weeks.get(monday) ?? 0;
    weeks.set(
      monday,
      tracker.aggregationStrategy === 'max' ||
        tracker.aggregationStrategy === 'boolean_any'
        ? Math.max(before, value)
        : before + value
    );
  }
  const reached = [...weeks].filter(([monday, value]) =>
    isReached(habit, monday, value)
  ).length;
  return { points: reached * WEEK_POINTS, reached };
}
