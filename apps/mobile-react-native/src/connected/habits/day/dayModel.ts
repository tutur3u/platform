import {
  type DayMark,
  type DayTotals,
  isOff,
  isReached,
  levelOf,
  markOf,
  planOn,
  plantStage,
  reachedWeeks,
  shiftDay,
  weeklyGoal,
  weekStart,
} from '@tuturuuu/habits-core';
import type { WaitingEntry } from '../../../data/kept-entries';
import {
  canQuickLogHabit,
  canTimeHabit,
  dayTotals,
  gardenOf,
  type HabitClock,
  type HabitEntry,
  habitQuickAmounts,
  type HabitTracker,
  planOf,
  waitingAsEntries,
} from '../../../logic/habits';
import type { HabitEntries } from '../../../state/habit-history';
import type { HabitRow } from '../../../state/habits-controller';
import { shownTotal } from '../habitItems';

/** What one tap on a habit does. */
export type HabitKind =
  | 'amount'
  | 'check'
  | 'mood'
  /** Its form asks for more than one tap can say. */
  | 'form';

export interface WeekDay {
  readonly day: string;
  /** Null while nobody knows. */
  readonly mark: DayMark | null;
  readonly value: number | undefined;
}

export interface DayHabit {
  readonly id: string;
  readonly tracker: HabitTracker;
  readonly kind: HabitKind;
  readonly canTime: boolean;
  /** What one tap can add, the usual amount first. */
  readonly amounts: readonly number[];
  /** Of the day, or of its week. Null while nobody knows. */
  readonly value: number | null;
  /** The goal as it was on that day. */
  readonly goal: number;
  readonly reached: boolean;
  readonly off: boolean;
  /** There is something to take back. */
  readonly canUndo: boolean;
  readonly week: readonly WeekDay[];
  /** Reached days of the week, of those wanted. Null for a habit by the week. */
  readonly weekMet: { readonly met: number; readonly wanted: number } | null;
  readonly streak: number;
  readonly plant: { readonly points: number; readonly stage: number } | null;
}

export function kindOf(tracker: HabitTracker): HabitKind {
  if (canQuickLogHabit(tracker, 'self')) return 'check';
  if (habitQuickAmounts(tracker).length > 0) return 'amount';
  return tracker.primaryMetricKey === 'rating' &&
    tracker.trackingMode === 'daily_summary' &&
    tracker.aggregationStrategy === 'max' &&
    tracker.targetValue === 1 &&
    tracker.inputSchema.length === 1
    ? 'mood'
    : 'form';
}

/** The days shown next to a habit: the seven up to the one on the page. */
export const weekUpTo = (day: string): string[] =>
  Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));

export function dayHabits({
  rows,
  entries,
  waiting,
  day,
  today,
  clock,
}: {
  readonly rows: readonly HabitRow[];
  readonly entries: HabitEntries;
  readonly waiting: readonly WaitingEntry[];
  readonly day: string;
  readonly today: string;
  readonly clock: HabitClock;
}): DayHabit[] {
  return rows.map((row) =>
    dayHabit(
      row,
      entries.get(row.card.tracker.id),
      waiting.filter(
        ({ habitId, stopped }) =>
          habitId === row.card.tracker.id && stopped === null
      ),
      { day, today, clock }
    )
  );
}

function dayHabit(
  { card: { tracker, currentMember }, total }: HabitRow,
  sent: readonly HabitEntry[] | undefined,
  waiting: readonly WaitingEntry[],
  {
    day,
    today,
    clock,
  }: {
    readonly day: string;
    readonly today: string;
    readonly clock: HabitClock;
  }
): DayHabit {
  const isDaily = tracker.targetPeriod === 'daily';
  const all = [...(sent ?? []), ...waitingAsEntries(tracker, waiting)];
  const days = dayTotals(tracker, all);
  const now = shownTotal(tracker, total, waiting, clock);
  // The list is newer than the days, which are read after it.
  if (isDaily) {
    if (now > 0) days.set(today, now);
    else days.delete(today);
  }
  const plan = planOf(tracker);
  const week = weekStart(day);
  const value = isDaily
    ? day === today
      ? now
      : sent
        ? (days.get(day) ?? 0)
        : null
    : week === weekStart(today)
      ? now
      : sent
        ? weekTotal(tracker, days, week)
        : null;
  const reached = value !== null && isReached(plan, day, value);
  const garden = sent && gardenOf(tracker, days);
  return {
    id: tracker.id,
    tracker,
    kind: kindOf(tracker),
    canTime: canTimeHabit(tracker),
    amounts: habitQuickAmounts(tracker),
    value,
    goal: planOn(plan, day).goal,
    reached,
    off: isDaily && !reached && isOff(plan, day),
    canUndo: all.some(({ entryDate }) => entryDate === day),
    week: weekUpTo(day).map((date) => {
      const logged = days.get(date);
      const isKnown = sent !== undefined || (isDaily && date === today);
      return { day: date, value: logged, mark: isKnown ? mark(date) : null };
    }),
    weekMet:
      isDaily && sent
        ? {
            met: reachedWeeks(plan, days).get(week) ?? 0,
            wanted: weeklyGoal(plan, week),
          }
        : null,
    streak: currentMember?.streak.currentStreak ?? 0,
    plant: garden
      ? { points: garden.points, stage: plantStage(garden.reached) }
      : null,
  };

  function mark(date: string): DayMark {
    const logged = days.get(date) ?? 0;
    if (isDaily) return markOf(plan, date, logged);
    // A day has no goal of its own here. That something was done counts.
    return logged > 0 ? 'reached' : 'empty';
  }
}

function weekTotal(
  { aggregationStrategy: how }: HabitTracker,
  days: DayTotals,
  monday: string
): number {
  const values = Array.from(
    { length: 7 },
    (_, index) => days.get(shiftDay(monday, index)) ?? 0
  );
  return how === 'max' || how === 'boolean_any'
    ? Math.max(...values)
    : values.reduce((sum, value) => sum + value, 0);
}

/** A day off counts only when its goal was reached anyway. */
export const dueOn = (habits: readonly DayHabit[]): readonly DayHabit[] =>
  habits.filter(({ reached, off }) => reached || !off);

/** What the timer runs for, then what is closest to its goal. */
export function nextOf(
  habits: readonly DayHabit[],
  timed: string | null
): DayHabit | null {
  const running = habits.find(({ id }) => id === timed);
  if (running) return running;
  let best: { readonly habit: DayHabit; readonly part: number } | null = null;
  for (const habit of habits) {
    if (habit.reached || habit.off || !(habit.goal > 0)) continue;
    const part = (habit.value ?? 0) / habit.goal;
    if (!best || part > best.part) best = { habit, part };
  }
  return best?.habit ?? null;
}

export interface GardenState {
  readonly points: number;
  readonly level: number;
  readonly plants: readonly {
    readonly habit: DayHabit;
    readonly stage: number;
  }[];
}

/** More plants than this would hide each other. */
const ROOM = 12;

/** Null until every habit is known: a part of the points would be wrong. */
export function gardenState(habits: readonly DayHabit[]): GardenState | null {
  let points = 0;
  const plants: GardenState['plants'][number][] = [];
  for (const habit of habits) {
    if (!habit.plant) return null;
    points += habit.plant.points;
    if (plants.length < ROOM) plants.push({ habit, stage: habit.plant.stage });
  }
  return { points, level: levelOf(points), plants };
}
