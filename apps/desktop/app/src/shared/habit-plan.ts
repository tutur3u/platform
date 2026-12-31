import { type Habit, type Plan, localDay, shiftDay } from './habits.ts';

/** How many days a week belong to a weekly goal unless the person says so. */
const USUAL = 5;
/** Far more plans or breaks than anybody makes. */
export const LIMIT = 200;

/** The plan that applied on a day. A change never reaches back. */
export function planOn(habit: Habit, day: string): Plan {
  return habit.was?.find(({ until }) => day <= until) ?? habit;
}

/** The habit as it was on a day, so that everything about that day agrees. */
export function onDay(habit: Habit, day: string): Habit {
  const { goal, rest, weekly } = planOn(habit, day);
  return { ...habit, goal, rest, weekly };
}

export function isReached(habit: Habit, day: string, value: number): boolean {
  const { goal } = planOn(habit, day);
  return !habit.damaged && goal >= 1 && Number.isFinite(value) && value >= goal;
}

export const isArchived = (habit: Habit) =>
  !!habit.pauses?.length && !habit.pauses.at(-1)?.to;

/** 0 is Sunday. A day has the same weekday everywhere. */
export const weekdayOf = (day: string) =>
  new Date(`${day}T12:00:00Z`).getUTCDay();

/** A day off, or a day on which the habit was archived. Neither breaks a streak. */
export function isOff(habit: Habit, day: string): boolean {
  return (
    !!planOn(habit, day).rest?.includes(weekdayOf(day)) ||
    !!habit.pauses?.some(({ from, to }) => from <= day && (!to || day < to))
  );
}

export type DayMark = 'reached' | 'begun' | 'off' | 'empty';

/** How a day stands, by the plan that applied on it. */
export function markOf(habit: Habit, day: string, value = 0): DayMark {
  if (isReached(habit, day, value)) return 'reached';
  if (value > 0) return 'begun';
  return isOff(habit, day) ? 'off' : 'empty';
}

/** Reached days without a gap up to today. Today still has time. */
export function streak(
  habit: Habit,
  days: ReadonlyMap<string, number>,
  today: string
): number {
  let first = today;
  for (const day of days.keys()) if (day < first) first = day;
  let length = 0;
  for (let day = today; day >= first; day = shiftDay(day, -1)) {
    if (isReached(habit, day, days.get(day) ?? 0)) length++;
    else if (day !== today && !isOff(habit, day)) break;
  }
  return length;
}

/** The Monday of the week that a day belongs to. */
export const weekStart = (day: string) =>
  shiftDay(day, -((weekdayOf(day) + 6) % 7));

/** The days to reach in the week that starts on this Monday. */
export function weeklyGoal(habit: Habit, monday: string): number {
  const { rest, weekly } = planOn(habit, shiftDay(monday, 6));
  return weekly ?? Math.max(1, Math.min(USUAL, 7 - (rest?.length ?? 0)));
}

/** The reached days of each week that has any. */
export function weeks(habit: Habit, days: ReadonlyMap<string, number>) {
  const found = new Map<string, number>();
  for (const [day, value] of days) {
    if (!isReached(habit, day, value)) continue;
    const monday = weekStart(day);
    found.set(monday, (found.get(monday) ?? 0) + 1);
  }
  return found;
}

const isSame = (a: Plan, b: Plan) =>
  a.goal === b.goal &&
  a.weekly === b.weekly &&
  (a.rest ?? []).join() === (b.rest ?? []).join();

/**
 * The new plan starts today, by the date of this Mac. A second change on one
 * day replaces the first. After the date went back, a plan that would start
 * later gives way too: the last change counts from today on.
 */
export function withPlan(habit: Habit, plan: Plan, now: Date): Habit {
  const today = localDay(now);
  if (isSame(planOn(habit, today), plan)) return habit;
  const until = shiftDay(today, -1);
  const { goal, rest, weekly } = planOn(habit, until);
  const was = (habit.was ?? []).filter((earlier) => earlier.until < until);
  return {
    ...habit,
    goal: plan.goal,
    rest: plan.rest,
    weekly: plan.weekly,
    was: [...was, { until, goal, rest, weekly }],
  };
}
