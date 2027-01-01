// Matches apps/mobile/lib/features/habits/cubit/habits_cubit_optimistic.dart, habit_tracker_presentation.dart, and view/habits_page.dart

import {
  addCalendarDays,
  compareCalendarDates,
  formatDateKey,
  getZonedParts,
  isoWeekdayOfDate,
  parseDateKey,
  type CalendarDate,
} from '../shared/zonedTime';
import type {
  HabitAggregationStrategy,
  HabitCardSummary,
  HabitEntry,
  HabitEntryKind,
  HabitFieldSchema,
  HabitScope,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTracker,
} from './types';

export interface HabitPeriodRange {
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate;
  readonly periodStart: string;
  readonly periodEnd: string;
}

/** Returns the inclusive `[periodStart, periodEnd]` containing `date`. Weekly periods run Monday..Sunday. */
export function getHabitPeriodForDate(
  period: HabitTargetPeriod,
  date: CalendarDate
): HabitPeriodRange {
  switch (period) {
    case 'daily': {
      const key = formatDateKey(date);
      return {
        startDate: date,
        endDate: date,
        periodStart: key,
        periodEnd: key,
      };
    }
    case 'weekly': {
      const weekday = isoWeekdayOfDate(date.year, date.month, date.day);
      const startDate = addCalendarDays(date, -(weekday - 1));
      const endDate = addCalendarDays(startDate, 6);
      return {
        startDate,
        endDate,
        periodStart: formatDateKey(startDate),
        periodEnd: formatDateKey(endDate),
      };
    }
    default: {
      const exhaustive: never = period;
      return exhaustive;
    }
  }
}

/** Returns today's calendar date and current habit period in `timeZone`. */
export function getCurrentHabitPeriod(
  period: HabitTargetPeriod,
  now: Date,
  timeZone: string
): { readonly today: CalendarDate; readonly period: HabitPeriodRange } {
  const parts = getZonedParts(now, timeZone);
  const today: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
  return {
    today,
    period: getHabitPeriodForDate(period, today),
  };
}

/** Whether `entryDate` (`YYYY-MM-DD`) falls within `tracker`'s current zoned period at `now`. */
export function isEntryInCurrentPeriod(
  tracker: HabitTracker,
  entryDate: string,
  now: Date,
  timeZone: string
): boolean {
  const parsed = parseDateKey(entryDate);
  if (parsed === null) return false;
  const { period } = getCurrentHabitPeriod(tracker.targetPeriod, now, timeZone);
  return (
    compareCalendarDates(parsed, period.startDate) >= 0 &&
    compareCalendarDates(parsed, period.endDate) <= 0
  );
}

/** Resolves the effective entry kind (`event_log` or `daily_summary`). */
export function resolveEntryKind(
  entry: Pick<HabitEntry, 'entryKind'>,
  tracker: Pick<HabitTracker, 'trackingMode'>
): HabitEntryKind {
  return entry.entryKind === 'daily_summary' ||
    tracker.trackingMode === 'daily_summary'
    ? 'daily_summary'
    : 'event_log';
}

/** Extracts the numeric primary metric from an entry, matching `habits_cubit_optimistic.dart`. */
export function extractPrimaryEntryValue(
  tracker: Pick<HabitTracker, 'primaryMetricKey'>,
  entry: Pick<HabitEntry, 'primaryValue' | 'values'>
): number {
  if (entry.primaryValue !== null && Number.isFinite(entry.primaryValue)) {
    return entry.primaryValue;
  }
  const raw = entry.values[tracker.primaryMetricKey];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'boolean') {
    return raw ? 1 : 0;
  }
  return 0;
}

/** Applies one entry value to a running aggregate according to `strategy`. */
export function applyHabitAggregation(
  currentValue: number,
  entryValue: number,
  strategy: HabitAggregationStrategy
): number {
  switch (strategy) {
    case 'max':
      return entryValue > currentValue ? entryValue : currentValue;
    case 'count_entries':
      return currentValue + 1;
    case 'boolean_any':
      return currentValue > 0 || entryValue > 0 ? 1 : 0;
    case 'sum':
      return currentValue + entryValue;
    default: {
      const exhaustive: never = strategy;
      return exhaustive;
    }
  }
}

/** Evaluates whether `value` satisfies `targetValue` under `operator`. */
export function isHabitTargetMet(
  value: number,
  targetValue: number,
  operator: HabitTargetOperator
): boolean {
  switch (operator) {
    case 'gte':
      return value >= targetValue;
    case 'eq':
      return Math.abs(value - targetValue) < 1e-9;
    default: {
      const exhaustive: never = operator;
      return exhaustive;
    }
  }
}

/**
 * Aggregates entries inside `[periodStart, periodEnd]`.
 * For `daily_summary` trackers (or entries), keeps only the latest entry per `entryDate`.
 */
export function aggregateHabitPeriodEntries(
  tracker: Pick<
    HabitTracker,
    'primaryMetricKey' | 'aggregationStrategy' | 'trackingMode'
  >,
  entries: readonly HabitEntry[],
  periodStart: CalendarDate,
  periodEnd: CalendarDate
): { readonly total: number; readonly entryCount: number } {
  const inPeriod = entries.filter((entry) => {
    const parsed = parseDateKey(entry.entryDate);
    if (parsed === null) return false;
    return (
      compareCalendarDates(parsed, periodStart) >= 0 &&
      compareCalendarDates(parsed, periodEnd) <= 0
    );
  });

  if (inPeriod.length === 0) {
    return { total: 0, entryCount: 0 };
  }

  let effectiveEntries: readonly HabitEntry[] = inPeriod;
  if (tracker.trackingMode === 'daily_summary') {
    const latestByDay = new Map<string, HabitEntry>();
    for (const entry of inPeriod) {
      const existing = latestByDay.get(entry.entryDate);
      if (existing === undefined || entry.updatedAt >= existing.updatedAt) {
        latestByDay.set(entry.entryDate, entry);
      }
    }
    effectiveEntries = Array.from(latestByDay.values());
  }

  let total = 0;
  let initialized = false;
  for (const entry of effectiveEntries) {
    const val = extractPrimaryEntryValue(tracker, entry);
    if (!initialized && tracker.aggregationStrategy === 'max') {
      total = val;
      initialized = true;
    } else {
      total = applyHabitAggregation(total, val, tracker.aggregationStrategy);
      initialized = true;
    }
  }

  return { total, entryCount: effectiveEntries.length };
}

/**
 * Determines whether a habit is due today in `timeZone`:
 * active, not archived, started on or before today, and current period target not yet met.
 */
export function isHabitDueToday(
  tracker: HabitTracker,
  currentPeriodTotal: number,
  now: Date,
  timeZone: string
): boolean {
  if (!tracker.isActive || tracker.archivedAt !== null) {
    return false;
  }
  const { today } = getCurrentHabitPeriod(tracker.targetPeriod, now, timeZone);
  const startDate = parseDateKey(tracker.startDate);
  if (startDate !== null && compareCalendarDates(startDate, today) > 0) {
    return false;
  }
  return !isHabitTargetMet(
    currentPeriodTotal,
    tracker.targetValue,
    tracker.targetOperator
  );
}

/** Primary field schema for a tracker, falling back to the first schema entry. */
export function primaryFieldForTracker(
  tracker: Pick<HabitTracker, 'primaryMetricKey' | 'inputSchema'>
): HabitFieldSchema | null {
  for (const field of tracker.inputSchema) {
    if (field.key === tracker.primaryMetricKey) {
      return field;
    }
  }
  return tracker.inputSchema[0] ?? null;
}

/**
 * 4-part quick-log guard matching `habits_page.dart:343-361`:
 * instant quick-log only when scope is `self`, composerMode is `quick_check`,
 * primary field is `boolean`, and there are no other required fields.
 */
export function canQuickLogHabit(
  tracker: Pick<
    HabitTracker,
    'composerMode' | 'primaryMetricKey' | 'inputSchema'
  >,
  scope: HabitScope
): boolean {
  if (scope !== 'self') return false;
  if (tracker.composerMode !== 'quick_check') return false;
  const primary = primaryFieldForTracker(tracker);
  if (primary === null || primary.type !== 'boolean') return false;
  const hasExtraRequired = tracker.inputSchema.some(
    (field) => field.required && field.key !== tracker.primaryMetricKey
  );
  return !hasExtraRequired;
}

/** How many amounts are offered at once. */
const QUICK_AMOUNTS = 3;

/** What one tap can add, for a habit that asks for a single number. */
export function habitQuickAmounts(
  tracker: Pick<
    HabitTracker,
    | 'trackingMode'
    | 'aggregationStrategy'
    | 'composerMode'
    | 'primaryMetricKey'
    | 'inputSchema'
    | 'quickAddValues'
  >
): readonly number[] {
  const primary = primaryFieldForTracker(tracker);
  if (
    primary?.key !== tracker.primaryMetricKey ||
    tracker.trackingMode !== 'event_log' ||
    tracker.aggregationStrategy !== 'sum' ||
    (primary.type !== 'number' && primary.type !== 'duration') ||
    tracker.inputSchema.some(
      ({ key, required }) => required && key !== tracker.primaryMetricKey
    )
  ) {
    return [];
  }
  const amounts = [
    ...new Set(
      tracker.quickAddValues.filter(
        (value) => Number.isFinite(value) && value > 0
      )
    ),
  ].slice(0, QUICK_AMOUNTS);
  if (amounts.length > 0) return amounts;
  return tracker.composerMode === 'quick_increment' ? [1] : [];
}

/** `fallback` where no letter or digit of the name can be in a key. */
export function slugifyHabitFieldKey(
  value: string,
  fallback = 'value'
): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized.length === 0 ? fallback : normalized;
}

export function normalizeQuickAddValues(values: readonly number[]): number[] {
  const unique = new Set<number>();
  for (const value of values) {
    if (!Number.isFinite(value) || value <= 0) continue;
    const rounded =
      Math.trunc(value) === value
        ? Math.trunc(value)
        : Number(value.toFixed(2));
    unique.add(rounded);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export interface HabitSummaryMetrics {
  readonly currentVolume: number;
  readonly metTarget: number;
  readonly topStreak: number;
  readonly totalTrackers: number;
}

/** Aggregates summary banner metrics across cards for `self`, `team`, or `member` scope. */
export function buildHabitSummaryMetrics(
  cards: readonly HabitCardSummary[],
  scope: HabitScope
): HabitSummaryMetrics {
  let currentVolume = 0;
  let metTarget = 0;
  let topStreak = 0;

  for (const card of cards) {
    const current =
      scope === 'team'
        ? (card.team?.totalValue ?? 0)
        : (card.currentMember?.currentPeriodTotal ?? 0);
    currentVolume += current;
    if (current >= card.tracker.targetValue) {
      metTarget += 1;
    }
    const streak =
      scope === 'team'
        ? (card.team?.topStreak ?? 0)
        : (card.currentMember?.streak.currentStreak ?? 0);
    if (streak > topStreak) {
      topStreak = streak;
    }
  }

  return {
    currentVolume,
    metTarget,
    topStreak,
    totalTrackers: cards.length,
  };
}
