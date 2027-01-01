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

const restBits = (days: number[] | undefined) =>
  (days ?? []).reduce((bits, day) => bits | (1 << day), 0);

/**
 * The goal of a day, and whether it was a day off, by the plan that applied on
 * it. The desktop app has the same rules in `habit-plan.ts`: a change never
 * reaches back, and a day off or without the habit breaks no streak.
 */
export function dayRules(tracker: HabitTracker) {
  const { was, pauses } = parts(tracker.plan_history);
  const now = restBits(tracker.rest_days);
  return (day: string) => {
    const number = dayNumber(day);
    const earlier = was.find(([until]) => number <= until);
    const rest = earlier ? earlier[2] : now;
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    return {
      goal: earlier ? earlier[1] : tracker.target_value,
      /** Days to reach in the week, or 0 without such a target. */
      weekly: earlier ? earlier[3] : (tracker.weekly_days ?? 0),
      off:
        (rest & (1 << weekday)) !== 0 ||
        pauses.some(([from, to]) => from <= number && (!to || number < to)),
    };
  };
}

/** Everything that decides how a day counts. */
export const PLAN_KEYS = [
  'target_value',
  'target_period',
  'target_operator',
  'rest_days',
  'weekly_days',
  'plan_history',
] as const;

const isSame = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What an edit changes about the plan. Repeating a stored value is no change. */
export const changedPlanKeys = (
  current: HabitTracker,
  changes: Record<string, unknown>
) =>
  PLAN_KEYS.filter(
    (key) => key in changes && !isSame(changes[key], current[key])
  );

/** Whether a habit has anything that an edit from an old copy could undo. */
export const hasPlan = ({
  rest_days,
  weekly_days,
  plan_history,
}: HabitPlan) => {
  const { was, pauses } = parts(plan_history);
  return (
    was.length + pauses.length > 0 ||
    Object.keys(chosenPlan({ rest_days, weekly_days })).length > 0
  );
};

/**
 * The history after a plan changes today, for an app that does not write it. The
 * plan up to yesterday keeps its days. A second change on one day adds nothing.
 */
function closePlan(
  tracker: HabitTracker,
  today: string
): HabitTrackerPlanHistory {
  const { was, pauses } = parts(tracker.plan_history);
  const until = dayNumber(today) - 1;
  const last = was.at(-1)?.[0] ?? dayNumber(tracker.start_date) - 1;
  if (last >= until) return tracker.plan_history ?? {};
  return {
    v: 1,
    was: [
      ...was,
      [
        until,
        tracker.target_value,
        restBits(tracker.rest_days),
        tracker.weekly_days ?? 0,
      ],
    ],
    pauses,
  };
}

/**
 * Whether a history an app sends keeps every stored plan and pause. It may add
 * later ones up to yesterday. Only an archived habit has an open pause, and no
 * app edits that one.
 */
const addsOnly = (
  stored: HabitTrackerPlanHistory | undefined,
  sent: HabitTrackerPlanHistory,
  today: string
) => {
  const [old, next] = [parts(stored), parts(sent)];
  const now = dayNumber(today);
  return (
    old.was.every((plan, at) => isSame(plan, next.was[at])) &&
    old.pauses.every(
      ([from, to], at) =>
        next.pauses[at]?.[0] === from && (!to || next.pauses[at]?.[1] === to)
    ) &&
    next.was
      .slice(old.was.length)
      .every(
        ([until], at) =>
          until < now && until > (next.was[old.was.length + at - 1]?.[0] ?? -1)
      ) &&
    next.pauses.every(([from, to], at) => {
      if (to === 0) return false;
      if (isSame(next.pauses[at], old.pauses[at])) return true;
      const before = next.pauses[at - 1];
      return (!before || before[1] <= from) && from < to && to <= now;
    })
  );
};

/** A new habit has nothing stored, so its whole history is added. */
export function assertAddsOnly(
  stored: HabitTrackerPlanHistory | undefined,
  sent: HabitTrackerPlanHistory,
  today: string
) {
  if (!addsOnly(stored, sent, today)) {
    throw new HabitTrackerError(
      'The earlier plans of this habit do not fit together',
      422
    );
  }
}

/**
 * The history an edit stores. An app that kept its own changes sends them as
 * further plans. Without any, the plan up to yesterday is closed here.
 */
export function nextHistory(
  tracker: HabitTracker,
  sent: HabitTrackerPlanHistory | undefined,
  today: string
): HabitTrackerPlanHistory {
  const stored = tracker.plan_history;
  if (sent) assertAddsOnly(stored, sent, today);
  const history = sent ?? stored;
  return parts(history).was.length > parts(stored).was.length
    ? (history ?? {})
    : closePlan({ ...tracker, plan_history: history }, today);
}

/** The history of a habit that is archived today, by the person's own day. */
export function goAway(
  history: HabitTrackerPlanHistory,
  today: string
): HabitTrackerPlanHistory {
  const { was, pauses } = parts(history);
  const last = pauses.at(-1);
  if (last?.[1] === 0) return history;
  const from = Math.max(dayNumber(today), last?.[1] ?? 0);
  return { v: 1, was, pauses: [...pauses, [from, 0]] };
}

const dayAt = (time: number, hours: number) =>
  new Date(time + hours * 36e5).toISOString().slice(0, 10);

/** The day it is where the day starts first, and where it starts last. */
const latestDay = (at: string) => dayAt(Date.parse(at), 14);
export const earliestDay = () => dayAt(Date.now(), -12);

/**
 * The history after a habit comes back today, with the time it was away. If the
 * archiving app did not say its day, the latest possible one counts, and without
 * a day to come back on the earliest: a day with the habit is never a day off.
 * Two people may live by different calendars, so less than 24 hours away is no
 * day off, whatever their dates say.
 */
export function comeBack(
  history: HabitTrackerPlanHistory | undefined,
  archivedAt: string,
  today: string
): HabitTrackerPlanHistory {
  const { was, pauses } = parts(history);
  const open = pauses.at(-1)?.[1] === 0 ? pauses.at(-1) : undefined;
  const closed = open ? pauses.slice(0, -1) : pauses;
  const from = open
    ? open[0]
    : Math.max(dayNumber(latestDay(archivedAt)), closed.at(-1)?.[1] ?? 0);
  const isShort = Date.now() - Date.parse(archivedAt) < DAY_MS;
  const to = isShort ? from : dayNumber(today);
  const kept: Parts['pauses'] = from < to ? [...closed, [from, to]] : closed;
  return was.length + kept.length > 0 ? { v: 1, was, pauses: kept } : {};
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
