// Matches apps/mobile/lib/data/models/habit_tracker.dart and features/habits/cubit/habits_cubit_optimistic.dart

import {
  addCalendarDays,
  compareCalendarDates,
  formatDateKey,
  parseDateKey,
  type CalendarDate,
} from '../shared/zonedTime';
import {
  aggregateHabitPeriodEntries,
  applyHabitAggregation,
  extractPrimaryEntryValue,
  getCurrentHabitPeriod,
  getHabitPeriodForDate,
  isEntryInCurrentPeriod,
  isHabitTargetMet,
  type HabitPeriodRange,
} from './evaluation';
import type {
  HabitCardSummary,
  HabitEntry,
  HabitMember,
  HabitPeriodMetric,
  HabitRecoveryWindowState,
  HabitStreakAction,
  HabitStreakSummary,
  HabitTracker,
} from './types';

function shiftHabitPeriod(
  tracker: Pick<HabitTracker, 'targetPeriod'>,
  period: HabitPeriodRange,
  step: number
): HabitPeriodRange {
  const days = tracker.targetPeriod === 'weekly' ? step * 7 : step;
  return getHabitPeriodForDate(
    tracker.targetPeriod,
    addCalendarDays(period.startDate, days)
  );
}

/**
 * Evaluates all periods from `tracker.startDate` through the current zoned period
 * at `now`, returning per-period metrics and the full streak summary.
 */
export function computeHabitStreakAndPeriods(input: {
  readonly tracker: HabitTracker;
  readonly entries: readonly HabitEntry[];
  readonly streakActions?: readonly HabitStreakAction[];
  readonly now: Date;
  readonly timeZone: string;
}): {
  readonly periods: readonly HabitPeriodMetric[];
  readonly streak: HabitStreakSummary;
} {
  const { tracker, entries, now, timeZone } = input;
  const actions = input.streakActions ?? [];
  const { period: currentPeriod } = getCurrentHabitPeriod(
    tracker.targetPeriod,
    now,
    timeZone
  );

  const parsedStart = parseDateKey(tracker.startDate);
  const firstPeriod =
    parsedStart !== null
      ? getHabitPeriodForDate(tracker.targetPeriod, parsedStart)
      : currentPeriod;

  if (
    compareCalendarDates(firstPeriod.startDate, currentPeriod.startDate) > 0
  ) {
    return {
      periods: [],
      streak: {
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
      },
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
    const success = met || usedFreeze || usedRepair;

    periods.push({
      periodStart: cursor.periodStart,
      periodEnd: cursor.periodEnd,
      total: agg.total,
      success,
      usedFreeze,
      usedRepair,
      entryCount: agg.entryCount,
    });

    cursor = shiftHabitPeriod(tracker, cursor, 1);
    guard++;
  }

  // Best streak and lastSuccessDate
  let bestStreak = 0;
  let running = 0;
  let lastSuccessDate: string | null = null;
  let successCount = 0;

  for (const p of periods) {
    if (p.success) {
      running += 1;
      if (running > bestStreak) bestStreak = running;
      lastSuccessDate = p.periodEnd;
      successCount += 1;
    } else {
      running = 0;
    }
  }

  // Current streak: if today/current period is incomplete, keep streak alive through previous period
  let currentStreak = 0;
  const lastIdx = periods.length - 1;
  const startWalk =
    lastIdx >= 0 && periods[lastIdx]?.success === false ? lastIdx - 1 : lastIdx;
  for (let i = startWalk; i >= 0; i--) {
    if (periods[i]?.success === true) {
      currentStreak += 1;
    } else {
      break;
    }
  }

  // Perfect weeks
  let perfectWeekCount = 0;
  if (tracker.targetPeriod === 'weekly') {
    perfectWeekCount = successCount;
  } else {
    const weekDaysSuccess = new Map<string, number>();
    for (const p of periods) {
      if (!p.success) continue;
      const d = parseDateKey(p.periodStart);
      if (d === null) continue;
      const weekKey = getHabitPeriodForDate('weekly', d).periodStart;
      weekDaysSuccess.set(weekKey, (weekDaysSuccess.get(weekKey) ?? 0) + 1);
    }
    for (const count of weekDaysSuccess.values()) {
      if (count >= 7) perfectWeekCount += 1;
    }
  }

  const freezesUsed = freezePeriods.size;
  const freezeCount = Math.max(0, tracker.freezeAllowance - freezesUsed);
  const consistencyRate =
    periods.length > 0 ? successCount / periods.length : 0;

  // Recovery window: eligible if a recent past period within recoveryWindowPeriods failed
  let recoveryWindow: HabitRecoveryWindowState = {
    eligible: false,
    periodStart: null,
    periodEnd: null,
    expiresOn: null,
    action: null,
  };
  if (tracker.recoveryWindowPeriods > 0 && periods.length >= 2) {
    const maxLookback = Math.min(
      tracker.recoveryWindowPeriods,
      periods.length - 1
    );
    for (let offset = 1; offset <= maxLookback; offset++) {
      const candidate = periods[periods.length - 1 - offset];
      if (candidate !== undefined && !candidate.success) {
        const candidateEnd = parseDateKey(candidate.periodEnd);
        const expiryDays =
          tracker.targetPeriod === 'weekly'
            ? tracker.recoveryWindowPeriods * 7
            : tracker.recoveryWindowPeriods;
        const expiresOn =
          candidateEnd !== null
            ? formatDateKey(addCalendarDays(candidateEnd, expiryDays))
            : null;
        recoveryWindow = {
          eligible: true,
          periodStart: candidate.periodStart,
          periodEnd: candidate.periodEnd,
          expiresOn,
          action: freezeCount > 0 ? 'freeze' : 'repair',
        };
        break;
      }
    }
  }

  return {
    periods,
    streak: {
      currentStreak,
      bestStreak,
      lastSuccessDate,
      freezeCount,
      freezesUsed,
      perfectWeekCount,
      consistencyRate,
      recoveryWindow,
    },
  };
}

/** Optimistically patches a card summary after creating a habit entry. */
export function applyOptimisticHabitEntry(
  summary: HabitCardSummary,
  entry: HabitEntry,
  fallbackMember: HabitMember | null,
  now: Date,
  timeZone: string
): HabitCardSummary {
  const tracker = summary.tracker;
  const entryValue = extractPrimaryEntryValue(tracker, entry);
  const affectsCurrent = isEntryInCurrentPeriod(
    tracker,
    entry.entryDate,
    now,
    timeZone
  );

  const baseMember =
    summary.currentMember ??
    (fallbackMember === null
      ? null
      : {
          member: fallbackMember,
          total: 0,
          entryCount: 0,
          currentPeriodTotal: 0,
          latestValue: null,
          latestEntryId: null,
          latestEntryDate: null,
          latestOccurredAt: null,
          latestValues: null,
          streak: {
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
          },
        });

  const nextCurrentMember =
    baseMember === null
      ? null
      : {
          ...baseMember,
          total: applyHabitAggregation(
            baseMember.total,
            entryValue,
            tracker.aggregationStrategy
          ),
          entryCount: baseMember.entryCount + 1,
          currentPeriodTotal: affectsCurrent
            ? applyHabitAggregation(
                baseMember.currentPeriodTotal,
                entryValue,
                tracker.aggregationStrategy
              )
            : baseMember.currentPeriodTotal,
          latestValue: entryValue,
          latestEntryId: entry.id,
          latestEntryDate: entry.entryDate,
          latestOccurredAt: entry.occurredAt ?? entry.createdAt,
          latestValues: entry.values,
        };

  const prevPeriodTotal = summary.currentMember?.currentPeriodTotal ?? 0;
  const nextPeriodTotal = nextCurrentMember?.currentPeriodTotal ?? 0;
  const nextTeam =
    summary.team === null
      ? null
      : {
          ...summary.team,
          totalEntries: summary.team.totalEntries + 1,
          totalValue:
            summary.team.totalValue + (nextPeriodTotal - prevPeriodTotal),
        };

  return {
    ...summary,
    currentMember: nextCurrentMember,
    team: nextTeam,
  };
}
