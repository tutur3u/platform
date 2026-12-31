import { MOST_ROWS } from '../shared/most-rows.ts';
import { planOf, type Timed } from './agenda.ts';
import { dayOf, daysBetween, type FirstDay, weekOf } from './dates.ts';

type Finished = { completed: number | null };
type Due = { end: number | null };

/** What was done on one day. Null: that day is not known. */
export type Day = { day: Date; count: number | null };

/**
 * The tasks finished on each of the last days, today last. A task without the
 * time at which it was finished counts nowhere. `isPart`: the app sent only the
 * latest ones, so the day of the oldest and all before it are not known.
 */
export function finishedOn(
  tasks: readonly Finished[],
  now: Date,
  days: number,
  isPart = false
): Day[] {
  const first = dayOf(now, 1 - days);
  const counts = Array.from({ length: days }, () => 0);
  let oldest = Number.POSITIVE_INFINITY;
  for (const { completed } of tasks) {
    if (completed === null || !Number.isFinite(completed)) continue;
    oldest = Math.min(oldest, completed);
    const at = daysBetween(first, new Date(completed));
    if (at >= 0 && at < days) counts[at] = (counts[at] ?? 0) + 1;
  }
  const unknown =
    isPart && Number.isFinite(oldest)
      ? daysBetween(first, new Date(oldest))
      : isPart
        ? days
        : -1;
  return counts.map((count, at) => ({
    day: dayOf(first, at),
    count: at <= unknown ? null : count,
  }));
}

/** Null as soon as one of the days is not known. */
export const sumOf = (days: readonly Day[]): number | null =>
  days.reduce<number | null>(
    (sum, { count }) => (sum === null || count === null ? null : sum + count),
    0
  );

/**
 * Finished today, and still open with a due date of today or before. Null: the
 * app left some out that may count. It sends the open ones by their due date.
 */
export function todayOf(
  open: readonly Due[],
  finished: readonly Finished[],
  now: Date
): { done: number; left: number } | null {
  const to = dayOf(now, 1).getTime();
  const isDue = ({ end }: Due) => end !== null && end < to;
  const done = sumOf(finishedOn(finished, now, 1, isCut(finished)));
  const last = open.at(-1);
  if (done === null || (isCut(open) && last && isDue(last))) return null;
  return { done, left: open.filter(isDue).length };
}

/** So long an answer may be only a part. */
export const isCut = (rows: readonly unknown[]): boolean =>
  rows.length >= MOST_ROWS;

/** How many days the map of the last weeks has. Its last week is this one. */
export function daysOfWeeks(
  now: Date,
  weeks: number,
  begins: FirstDay
): number {
  const first = dayOf(weekOf(now, begins), -7 * (weeks - 1));
  return daysBetween(first, now) + 1;
}

/** 0 for nothing, else 1 to 4 by its share of the best day. */
export const levelOf = (count: number, most: number): number =>
  count > 0 && most > 0 ? Math.min(4, Math.ceil((count / most) * 4)) : 0;

/** Today and the days after it, with the number of events on each. */
export const eventsOn = (
  events: Timed[],
  now: Date,
  days: number
): { day: Date; count: number }[] =>
  Array.from({ length: days }, (_, ahead) => {
    const day = dayOf(now, ahead);
    const { whole, blocks } = planOf(events, day);
    return { day, count: whole.length + blocks.length };
  });
