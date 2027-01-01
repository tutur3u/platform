/** What a habit asks for. */
export interface HabitPlan {
  readonly goal: number;
  /** Weekdays off, 0 is Sunday. */
  readonly rest?: readonly number[] | undefined;
  /** Days to reach in a week. Without it the usual number counts. */
  readonly weekly?: number | undefined;
}

export interface PlannedHabit extends HabitPlan {
  /** Earlier plans, the oldest first, each with its last day. */
  readonly was?:
    | readonly (HabitPlan & { readonly until: string })[]
    | undefined;
  /** From the first day without the habit to the day it came back, if it did. */
  readonly pauses?:
    | readonly { readonly from: string; readonly to?: string | undefined }[]
    | undefined;
  /** Set when nobody can read its values. Such a habit earns nothing. */
  readonly damaged?: unknown;
  /** The goal is this number and no more. */
  readonly exact?: boolean | undefined;
}

/** What was logged on each day that has an entry. */
export type DayTotals = ReadonlyMap<string, number>;

/** Days to reach in a week unless the person says so. */
const USUAL_WEEK = 5;
/** The most plans, and the most pauses, that the server takes for a habit. */
export const PLAN_LIMIT = 200;

export function shiftDay(day: string, offset: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** 0 is Sunday. A day has the same weekday everywhere. */
export const weekdayOf = (day: string): number =>
  new Date(`${day}T12:00:00Z`).getUTCDay();

/** The Monday of the week that a day belongs to. */
export const weekStart = (day: string): string =>
  shiftDay(day, -((weekdayOf(day) + 6) % 7));

/** The plan that applied on a day. */
export const planOn = (habit: PlannedHabit, day: string): HabitPlan =>
  habit.was?.find(({ until }) => day <= until) ?? habit;

export function isReached(
  habit: PlannedHabit,
  day: string,
  value: number
): boolean {
  const { goal } = planOn(habit, day);
  if (habit.damaged || !(goal > 0) || !Number.isFinite(value)) return false;
  return habit.exact ? Math.abs(value - goal) < 1e-9 : value >= goal;
}

/** A day off, or a day without the habit. Neither breaks a streak. */
export const isOff = (habit: PlannedHabit, day: string): boolean =>
  !!planOn(habit, day).rest?.includes(weekdayOf(day)) ||
  !!habit.pauses?.some(({ from, to }) => from <= day && (!to || day < to));

export type DayMark = 'reached' | 'begun' | 'off' | 'empty';

/** How a day stands, by the plan that applied on it. */
export function markOf(habit: PlannedHabit, day: string, value = 0): DayMark {
  if (isReached(habit, day, value)) return 'reached';
  if (value > 0) return 'begun';
  return isOff(habit, day) ? 'off' : 'empty';
}

/** Reached days without a gap up to today. Today still has time. */
export function streakOf(
  habit: PlannedHabit,
  days: DayTotals,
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

/** The days to reach in the week that starts on this Monday. */
export function weeklyGoal(habit: PlannedHabit, monday: string): number {
  const { rest, weekly } = planOn(habit, shiftDay(monday, 6));
  return weekly ?? Math.max(1, Math.min(USUAL_WEEK, 7 - (rest?.length ?? 0)));
}

/** The number of reached days of each week that has any, by its Monday. */
export function reachedWeeks(
  habit: PlannedHabit,
  days: DayTotals
): Map<string, number> {
  const found = new Map<string, number>();
  for (const [day, value] of days) {
    if (!isReached(habit, day, value)) continue;
    const monday = weekStart(day);
    found.set(monday, (found.get(monday) ?? 0) + 1);
  }
  return found;
}

const samePlan = (a: HabitPlan, b: HabitPlan) =>
  a.goal === b.goal &&
  a.weekly === b.weekly &&
  (a.rest ?? []).join() === (b.rest ?? []).join();

/**
 * The new plan starts today. A second change on one day replaces the first.
 * After the date went back, a plan that would start later gives way too: the
 * last change counts from today on.
 */
export function withPlan<T extends PlannedHabit>(
  habit: T,
  plan: HabitPlan,
  today: string
): T {
  if (samePlan(planOn(habit, today), plan)) return habit;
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

export const DAY_POINTS = 10;
export const WEEK_POINTS = 20;

/** Once for each day and once for each week, however often it was logged. */
export function pointsOf(habit: PlannedHabit, days: DayTotals): number {
  let points = 0;
  for (const [day, value] of days) {
    if (isReached(habit, day, value)) points += DAY_POINTS;
  }
  for (const [monday, count] of reachedWeeks(habit, days)) {
    if (count >= weeklyGoal(habit, monday)) points += WEEK_POINTS;
  }
  return points;
}

/** The points at which a level begins: 0, 50, 150, 300, 500 and so on. */
export const levelStart = (level: number): number => 25 * level * (level - 1);

export function levelOf(points: number): number {
  let level = 1;
  while (levelStart(level + 1) <= points) level++;
  return level;
}

/** What joins the garden, and from which level on. */
export const unlocks = [
  { level: 2, id: 'butterflies' },
  { level: 3, id: 'tree' },
  { level: 4, id: 'path' },
  { level: 5, id: 'pond' },
  { level: 7, id: 'bird' },
  { level: 9, id: 'bench' },
  { level: 12, id: 'lanterns' },
] as const;
export type Unlock = (typeof unlocks)[number]['id'];

/** From a seed to full bloom, by the number of reached days. */
const GROWTH = [0, 1, 3, 7, 14, 30] as const;

export const plantStage = (reachedDays: number): number =>
  GROWTH.filter((needed) => reachedDays >= needed).length - 1;

/** The plan of a habit as the habit routes write it. */
export interface PlanFields {
  /** Null when nobody has chosen any. */
  readonly weekly_days: number | null;
  readonly rest_days: readonly number[];
  readonly plan_history:
    | Record<string, never>
    | {
        readonly v: 1;
        /** Last day, goal, days off as bits (Sunday is 1), days a week or 0. */
        readonly was: readonly (readonly [number, number, number, number])[];
        /** First day without the habit, and the day it came back or 0. */
        readonly pauses: readonly (readonly [number, number])[];
      };
}

const FIRST_DAY = Date.UTC(2020, 0, 1);
const DAY = 86_400_000;

/** The server counts days from 1 January 2020. */
const numberOf = (day: string) =>
  Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - FIRST_DAY) / DAY));
const dayOf = (number: number) =>
  new Date(FIRST_DAY + number * DAY).toISOString().slice(0, 10);

const isWhole = (value: unknown, least: number, most: number) =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= least &&
  value <= most;
const isDay = (value: unknown): value is number => isWhole(value, 0, 36_525);

const weekdays = (values: readonly unknown[]) => {
  const days = [...new Set(values.filter((day) => isWhole(day, 0, 6)))].sort();
  // A week without a single day for the habit is no plan.
  return days.length > 0 && days.length < 7 ? (days as number[]) : undefined;
};
const fromBits = (bits: number) =>
  weekdays([0, 1, 2, 3, 4, 5, 6].filter((day) => bits & (1 << day)));
const toBits = (rest: readonly number[] = []) =>
  rest.reduce((bits, day) => bits | (1 << day), 0);

const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

/**
 * The habit behind an answer of the server. What is missing or cannot be read is
 * left out, so that the usual weekly goal counts and no day is off.
 */
export function readPlan(
  goal: number,
  fields: { readonly [Key in keyof PlanFields]?: unknown }
): PlannedHabit {
  const { weekly_days, rest_days, plan_history } = fields;
  const history =
    typeof plan_history === 'object' && plan_history !== null
      ? (plan_history as Record<string, unknown>)
      : {};
  const known = history.v === 1;
  const was = listOf(known ? history.was : null).flatMap((item) => {
    const [until, before, bits, weekly] = listOf(item);
    if (!isDay(until) || typeof before !== 'number' || !(before > 0)) return [];
    return {
      until: dayOf(until),
      goal: before,
      rest: isWhole(bits, 0, 127) ? fromBits(bits as number) : undefined,
      weekly: isWhole(weekly, 1, 7) ? (weekly as number) : undefined,
    };
  });
  const pauses = listOf(known ? history.pauses : null).flatMap((item) => {
    const [from, to] = listOf(item);
    if (!isDay(from) || !isDay(to)) return [];
    return { from: dayOf(from), to: to === 0 ? undefined : dayOf(to) };
  });
  return {
    goal,
    rest: weekdays(listOf(rest_days)),
    weekly: isWhole(weekly_days, 1, 7) ? (weekly_days as number) : undefined,
    was: was.sort((a, b) => (a.until < b.until ? -1 : 1)),
    pauses,
  };
}

/** What to send to the server for a habit. */
export function planFields(habit: PlannedHabit): PlanFields {
  // Nothing is cut off at the limit: the server refuses to lose earlier plans.
  const was = habit.was ?? [];
  const pauses = habit.pauses ?? [];
  return {
    weekly_days: habit.weekly ?? null,
    rest_days: [...(habit.rest ?? [])],
    plan_history:
      was.length + pauses.length === 0
        ? {}
        : {
            v: 1,
            was: was.map(
              ({ until, goal, rest, weekly }) =>
                [numberOf(until), goal, toBits(rest), weekly ?? 0] as const
            ),
            pauses: pauses.map(
              ({ from, to }) => [numberOf(from), to ? numberOf(to) : 0] as const
            ),
          },
  };
}
