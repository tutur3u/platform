import type {
  HabitTracker,
  HabitTrackerInput,
  HabitTrackerPlanHistory,
} from '@tuturuuu/types/primitives/HabitTracker';
import { HabitTrackerError } from './errors';
import { habitTrackerPlanHistorySchema } from './schemas';

export type HabitPlan = Pick<
  HabitTracker,
  'is_private' | 'rest_days' | 'weekly_days' | 'plan_history'
>;
type DatabaseError = { code?: string; message?: string } | null;

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

/**
 * The columns from migration 20261229100044. Before it reaches a database they
 * are left out altogether, so an app can tell "not private" from "cannot say".
 */
export function mapPlan(row: Record<string, unknown>): HabitPlan {
  if (!('is_private' in row)) return {};
  return {
    is_private: row.is_private === true,
    rest_days: Array.isArray(row.rest_days) ? row.rest_days.map(Number) : [],
    weekly_days: typeof row.weekly_days === 'number' ? row.weekly_days : null,
    // Whatever nobody can read earns nothing, and breaks no list.
    plan_history:
      habitTrackerPlanHistorySchema.safeParse(row.plan_history).data ?? {},
  };
}

/**
 * The plan columns a request asks to write, and only those. A habit may have
 * days off and a number of days to reach in a week at once.
 */
export function planColumns(input: Partial<HabitTrackerInput>): HabitPlan {
  const { is_private, rest_days, weekly_days, plan_history } = input;
  return {
    ...(is_private === undefined ? {} : { is_private }),
    ...(rest_days
      ? { rest_days: [...new Set(rest_days)].sort((a, b) => a - b) }
      : {}),
    ...(weekly_days === undefined ? {} : { weekly_days }),
    ...(plan_history === undefined ? {} : { plan_history }),
  };
}

const DAY_MS = 864e5;
const FIRST_DAY = Date.UTC(2020, 0, 1);

/** How a day is written in `plan_history`. */
export const dayNumber = (day: string) =>
  Math.round((Date.parse(`${day}T00:00:00Z`) - FIRST_DAY) / DAY_MS);

type Parts = Omit<Extract<HabitTrackerPlanHistory, { v: 1 }>, 'v'>;

const parts = (history: HabitTrackerPlanHistory | undefined): Parts =>
  history && 'v' in history
    ? { was: history.was, pauses: history.pauses }
    : { was: [], pauses: [] };

/**
 * The goal of a day, and whether it was a day off, by the plan that applied on
 * it. The desktop app has the same rules in `habit-plan.ts`: a change never
 * reaches back, and a day off or without the habit breaks no streak.
 */
export function dayRules(tracker: HabitTracker) {
  const { was, pauses } = parts(tracker.plan_history);
  const now = (tracker.rest_days ?? []).reduce(
    (bits, day) => bits | (1 << day),
    0
  );
  return (day: string) => {
    const number = dayNumber(day);
    const earlier = was.find(([until]) => number <= until);
    const rest = earlier ? earlier[2] : now;
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    return {
      goal: earlier ? earlier[1] : tracker.target_value,
      off:
        (rest & (1 << weekday)) !== 0 ||
        pauses.some(([from, to]) => from <= number && (!to || number < to)),
    };
  };
}

/** The history after a habit comes back today, with the time it was away. */
export function comeBack(
  history: HabitTrackerPlanHistory | undefined,
  archivedOn: string,
  today: string
): HabitTrackerPlanHistory {
  const { was, pauses } = parts(history);
  const open = pauses.at(-1)?.[1] === 0 ? pauses.at(-1) : undefined;
  const closed = open ? pauses.slice(0, -1) : pauses;
  const from = open ? open[0] : dayNumber(archivedOn);
  const to = dayNumber(today);
  // Archived and back on one day leaves nothing behind.
  return { v: 1, was, pauses: from < to ? [...closed, [from, to]] : closed };
}

/** Leaves out what equals the default, which needs no column. */
export function chosenPlan(plan: HabitPlan): HabitPlan {
  return Object.fromEntries(
    Object.entries(plan).filter(([, value]) =>
      Array.isArray(value)
        ? value.length > 0
        : isObject(value)
          ? Object.keys(value).length > 0
          : Boolean(value)
    )
  );
}

/** Never drops such a wish silently: a private mark must not get lost. */
export const planNotReady = () =>
  new HabitTrackerError('This habit setting is not available here yet', 501);

export const isMissingColumn = (error: DatabaseError) =>
  error?.code === '42703' || error?.code === 'PGRST204';

/** The columns a plan needs. A habit can keep a plan only with all of them. */
export const PLAN_COLUMNS = 'is_private, rest_days, weekly_days, plan_history';

/** A history nobody can read back would hide every earlier plan. */
export const isReadableHistory = (history: HabitTrackerPlanHistory) =>
  habitTrackerPlanHistorySchema.safeParse(history).success;

/** The database measures the history. 22001 is its general rule for size. */
export const isPlanTooLong = (error: DatabaseError, plan: HabitPlan) =>
  plan.plan_history !== undefined &&
  (error?.code === '22001' ||
    (error?.code === '23514' && /plan_history/.test(error.message ?? '')));

export const planTooLong = () =>
  new HabitTrackerError('This habit has too many earlier plans to save', 413);
