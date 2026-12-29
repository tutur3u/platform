import type { Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../../logic/finance/amountExpression';
import {
  aggregateHabitPeriodEntries,
  isHabitTargetMet,
  type HabitEntry,
  type HabitPeriodMetric,
  type HabitRecoveryWindowState,
  type HabitStreakAction,
  type HabitStreakSummary,
  type HabitTargetPeriod,
  type HabitTracker,
} from '../../logic/habits';
import {
  normalizeFirstDayOfWeek,
  type FirstDayIndex,
  type FirstDayOfWeek,
} from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarDays,
  calendarDayDiff,
  compareCalendarDates,
  formatDateKey,
  getZonedParts,
  isoWeekdayOfDate,
  parseDateKey,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import type { HabitMemberSummaryDisplay } from './partsTypes';

/** Weekly habit periods on the server always start on ISO Monday (1). */
export const HABIT_WEEK_STARTS_ON: FirstDayIndex = 1;

export interface HabitPeriodBounds {
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate;
  readonly periodStart: string;
  readonly periodEnd: string;
}

/**
 * Returns the inclusive `[periodStart, periodEnd]` containing `date` using
 * shared calendar arithmetic and the caller's first-day-of-week (defaults to
 * ISO Monday = 1, matching the habit tracker server).
 */
export function getHabitPeriodRangeForDate(
  period: HabitTargetPeriod,
  date: CalendarDate,
  weekStartsOn: FirstDayOfWeek | FirstDayIndex = 1
): HabitPeriodBounds {
  if (period === 'daily') {
    const key = formatDateKey(date);
    return {
      startDate: date,
      endDate: date,
      periodStart: key,
      periodEnd: key,
    };
  }

  const normalizedStart = normalizeFirstDayOfWeek(weekStartsOn);
  const weekday = isoWeekdayOfDate(date.year, date.month, date.day);
  const offset = (weekday - normalizedStart + 7) % 7;
  const startDate = addCalendarDays(date, -offset);
  const endDate = addCalendarDays(startDate, 6);
  return {
    startDate,
    endDate,
    periodStart: formatDateKey(startDate),
    periodEnd: formatDateKey(endDate),
  };
}

/**
 * Resolves today's wall-clock date and current habit period in `timeZone`
 * using the shared `zonedTime` and `firstDayOfWeek` helpers.
 */
export function getCurrentHabitPeriodRange(
  period: HabitTargetPeriod,
  now: Date,
  timeZone: string,
  weekStartsOn: FirstDayOfWeek | FirstDayIndex = 1
): { readonly today: CalendarDate; readonly period: HabitPeriodBounds } {
  const parts = getZonedParts(now, timeZone);
  const today: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
  return {
    today,
    period: getHabitPeriodRangeForDate(period, today, weekStartsOn),
  };
}

function shiftPeriodRange(
  period: HabitTargetPeriod,
  range: HabitPeriodBounds,
  step: number,
  weekStartsOn: FirstDayOfWeek | FirstDayIndex
): HabitPeriodBounds {
  const deltaDays = period === 'weekly' ? step * 7 : step;
  return getHabitPeriodRangeForDate(
    period,
    addCalendarDays(range.startDate, deltaDays),
    weekStartsOn
  );
}

/**
 * Computes habit period metrics and streak summary across month ends, leap
 * years, Monday weekly windows, and DST / timezone clock changes via the
 * shared `zonedTime` calendar functions. Server values win whenever supplied.
 */
export function computeHabitPeriodSummary(input: {
  readonly tracker: HabitTracker;
  readonly entries: readonly HabitEntry[];
  readonly streakActions?: readonly HabitStreakAction[];
  readonly now: Date;
  readonly timeZone: string;
  readonly serverPeriods?: readonly HabitPeriodMetric[] | null;
  readonly serverStreak?: HabitStreakSummary | null;
}): {
  readonly periods: readonly HabitPeriodMetric[];
  readonly streak: HabitStreakSummary;
} {
  if (input.serverPeriods != null && input.serverStreak != null) {
    return {
      periods: input.serverPeriods,
      streak: input.serverStreak,
    };
  }

  const { tracker, entries, now, timeZone } = input;
  const weekStartsOn = HABIT_WEEK_STARTS_ON;
  const actions = input.streakActions ?? [];
  const { period: currentPeriod } = getCurrentHabitPeriodRange(
    tracker.targetPeriod,
    now,
    timeZone,
    weekStartsOn
  );

  const parsedStart = parseDateKey(tracker.startDate);
  const firstPeriod =
    parsedStart !== null
      ? getHabitPeriodRangeForDate(
          tracker.targetPeriod,
          parsedStart,
          weekStartsOn
        )
      : currentPeriod;

  if (
    compareCalendarDates(firstPeriod.startDate, currentPeriod.startDate) > 0
  ) {
    const emptyStreak: HabitStreakSummary = {
      currentStreak: 0,
      bestStreak: 0,
      lastSuccessDate: null,
      freezeCount: tracker.freezeAllowance,
      freezesUsed: 0,
      perfectWeekCount: 0,
      consistencyRate: 0,
      recoveryWindow: {
        eligible: false,
        periodStart: null,
        periodEnd: null,
        expiresOn: null,
        action: null,
      },
    };
    return {
      periods: input.serverPeriods ?? [],
      streak: input.serverStreak ?? emptyStreak,
    };
  }

  const freezePeriods = new Set<string>();
  const repairPeriods = new Set<string>();
  for (const action of actions) {
    if (action.actionType === 'freeze') {
      freezePeriods.add(action.periodStart);
    } else if (action.actionType === 'repair') {
      repairPeriods.add(action.periodStart);
    }
  }

  const periods: HabitPeriodMetric[] = [];
  let cursor = firstPeriod;
  let guard = 0;

  while (
    compareCalendarDates(cursor.startDate, currentPeriod.startDate) <= 0 &&
    guard < 4000
  ) {
    const agg = aggregateHabitPeriodEntries(
      tracker,
      entries,
      cursor.startDate,
      cursor.endDate
    );
    const met =
      agg.entryCount > 0 &&
      isHabitTargetMet(agg.total, tracker.targetValue, tracker.targetOperator);
    const usedFreeze = freezePeriods.has(cursor.periodStart);
    const usedRepair = repairPeriods.has(cursor.periodStart);

    periods.push({
      periodStart: cursor.periodStart,
      periodEnd: cursor.periodEnd,
      total: agg.total,
      success: met,
      usedFreeze,
      usedRepair,
      entryCount: agg.entryCount,
    });

    cursor = shiftPeriodRange(tracker.targetPeriod, cursor, 1, weekStartsOn);
    guard += 1;
  }

  const isEffectiveSuccess = (metric: HabitPeriodMetric): boolean =>
    metric.success || metric.usedFreeze || metric.usedRepair;

  let bestStreak = 0;
  let running = 0;
  let lastSuccessDate: string | null = null;

  for (const metric of periods) {
    if (isEffectiveSuccess(metric)) {
      running += 1;
      if (running > bestStreak) bestStreak = running;
      lastSuccessDate = metric.periodEnd;
    } else {
      running = 0;
    }
  }

  let currentStreak = 0;
  const lastIdx = periods.length - 1;
  const lastMetric = lastIdx >= 0 ? periods[lastIdx] : undefined;
  const startWalk =
    lastMetric &&
    lastMetric.periodStart === currentPeriod.periodStart &&
    !lastMetric.success
      ? lastIdx - 1
      : lastIdx;
  for (let i = startWalk; i >= 0; i -= 1) {
    const metric = periods[i];
    if (metric && isEffectiveSuccess(metric)) {
      currentStreak += 1;
    } else {
      break;
    }
  }

  const closedPeriods = periods.filter(
    (metric) => metric.periodStart !== currentPeriod.periodStart
  );

  let perfectWeekCount = 0;
  if (tracker.targetPeriod === 'weekly') {
    perfectWeekCount = closedPeriods.filter(isEffectiveSuccess).length;
  } else {
    const byWeek = new Map<string, HabitPeriodMetric[]>();
    for (const metric of closedPeriods) {
      const date = parseDateKey(metric.periodStart);
      if (date === null) continue;
      const weekKey = getHabitPeriodRangeForDate(
        'weekly',
        date,
        weekStartsOn
      ).periodStart;
      const bucket = byWeek.get(weekKey) ?? [];
      bucket.push(metric);
      byWeek.set(weekKey, bucket);
    }
    for (const weekMetrics of byWeek.values()) {
      if (weekMetrics.length >= 7 && weekMetrics.every(isEffectiveSuccess)) {
        perfectWeekCount += 1;
      }
    }
  }

  const freezesUsed = actions.filter(
    (action) => action.actionType === 'freeze'
  ).length;
  const freezeCount = tracker.freezeAllowance;
  const totalClosedPeriods = closedPeriods.length;
  const closedSuccessCount = closedPeriods.filter(isEffectiveSuccess).length;
  const consistencyRate =
    totalClosedPeriods === 0
      ? 0
      : Number(((closedSuccessCount / totalClosedPeriods) * 100).toFixed(1));

  let recoveryWindow: HabitRecoveryWindowState = {
    eligible: false,
    periodStart: null,
    periodEnd: null,
    expiresOn: null,
    action: null,
  };
  if (tracker.recoveryWindowPeriods > 0 && closedPeriods.length > 0) {
    const failedMetric = [...closedPeriods]
      .reverse()
      .find((metric) => !isEffectiveSuccess(metric));
    if (failedMetric) {
      const failedStart = parseDateKey(failedMetric.periodStart);
      const failedEnd = parseDateKey(failedMetric.periodEnd);
      if (failedStart !== null && failedEnd !== null) {
        const diffDays = calendarDayDiff(currentPeriod.startDate, failedStart);
        const distance =
          tracker.targetPeriod === 'weekly'
            ? Math.floor(diffDays / 7)
            : diffDays;
        if (distance <= tracker.recoveryWindowPeriods) {
          const expiryDays =
            tracker.targetPeriod === 'weekly'
              ? tracker.recoveryWindowPeriods * 7
              : tracker.recoveryWindowPeriods;
          recoveryWindow = {
            eligible: true,
            periodStart: failedMetric.periodStart,
            periodEnd: failedMetric.periodEnd,
            expiresOn: formatDateKey(addCalendarDays(failedEnd, expiryDays)),
            action: 'repair',
          };
        }
      }
    }
  }

  const computedStreak: HabitStreakSummary = {
    currentStreak,
    bestStreak,
    lastSuccessDate,
    freezeCount,
    freezesUsed,
    perfectWeekCount,
    consistencyRate,
    recoveryWindow,
  };

  return {
    periods: input.serverPeriods ?? periods,
    streak: input.serverStreak ?? computedStreak,
  };
}

/**
 * Filters member summaries to exclude anyone who does not share habits and
 * hides all member summaries on personal workspaces.
 */
export function filterSharedMemberSummaries(
  summaries: readonly HabitMemberSummaryDisplay[],
  isPersonalWorkspace: boolean
): readonly HabitMemberSummaryDisplay[] {
  if (isPersonalWorkspace) return [];
  return summaries.filter((item) => item.sharesHabits !== false);
}

/**
 * Parses a non-negative decimal through the shared reader
 * (`normalizeAmountInput` + `isAmbiguousAmount(normalized, 2)`). Accepts comma
 * and dot decimals and exact zero without guessing invalid or ambiguous text.
 */
export function parseHabitNonNegativeDecimal(
  raw: string,
  locale: Locale
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const decimal = locale === 'vi' ? ',' : '.';
  const grouping = locale === 'vi' ? '.' : ',';
  const normalized = normalizeAmountInput(trimmed, decimal, grouping);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.endsWith('.')
      ? normalized.slice(0, -1)
      : normalized;
  const value = Number(canonical);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Strictly parses a positive integer (`>= 1`) without guessing or ignoring trailing text. */
export function parseHabitPositiveInt(
  raw: string,
  maxValue?: number
): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 1) return null;
  if (maxValue !== undefined && value > maxValue) return null;
  return value;
}
