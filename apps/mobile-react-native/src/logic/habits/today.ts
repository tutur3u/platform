import {
  compareCalendarDates,
  formatDateKey,
  parseDateKey,
  parseTimestamp,
  zonedMidnightUtcMs,
} from '../shared/zonedTime';
import {
  aggregateHabitPeriodEntries,
  getCurrentHabitPeriod,
  type HabitPeriodRange,
} from './evaluation';
import type {
  HabitCardSummary,
  HabitDetailResponse,
  HabitEntry,
  HabitTargetPeriod,
  HabitTracker,
} from './types';

const MS_PER_DAY = 86_400_000;

/** Where and when the person is. */
export interface HabitClock {
  readonly now: Date;
  readonly timeZone: string;
}

/** The person's calendar day, which is the day a new entry is stored under. */
export function habitToday({ now, timeZone }: HabitClock): string {
  return formatDateKey(getCurrentHabitPeriod('daily', now, timeZone).today);
}

/** The person's day or week, by their own calendar. */
export function currentHabitPeriod(
  period: HabitTargetPeriod,
  { now, timeZone }: HabitClock
): HabitPeriodRange {
  return getCurrentHabitPeriod(period, now, timeZone).period;
}

/**
 * Whether the person and the server are in the same day or week. The server
 * starts and ends periods by UTC, so its streaks and rankings are for another
 * period than the person's in the hours between their midnight and UTC's.
 */
export function isServerPeriod(
  period: HabitTargetPeriod,
  clock: HabitClock
): boolean {
  return (
    getCurrentHabitPeriod(period, clock.now, 'UTC').period.periodStart ===
    currentHabitPeriod(period, clock).periodStart
  );
}

/**
 * What the person logged in their current day or week, or null when only the
 * habit's own entries can tell. The server's total is for its own period.
 */
export function habitCardTotal(
  { tracker, currentMember }: HabitCardSummary,
  clock: HabitClock
): number | null {
  if (!currentMember) return 0;
  const { startDate } = currentHabitPeriod(tracker.targetPeriod, clock);
  if (isServerPeriod(tracker.targetPeriod, clock)) {
    return currentMember.currentPeriodTotal;
  }
  const { latestEntryDate, latestOccurredAt } = currentMember;
  if (!latestEntryDate && !latestOccurredAt) return 0;
  const day = parseDateKey(latestEntryDate ?? '');
  const at = parseTimestamp(latestOccurredAt)?.getTime();
  const starts = zonedMidnightUtcMs(
    startDate.year,
    startDate.month,
    startDate.day,
    clock.timeZone
  );
  // An entry can be logged for another day than the one it was written on, so
  // only a clearly earlier latest entry proves that there is none.
  const earlier =
    day !== null &&
    at !== undefined &&
    compareCalendarDates(day, startDate) < 0 &&
    at < starts - MS_PER_DAY;
  return earlier ? 0 : null;
}

/**
 * The same total from one habit's details. They list the latest entries of all
 * members, so while the periods differ it can miss some in a very busy team.
 */
export function habitDetailTotal(
  {
    tracker,
    currentMember,
    currentPeriodMetrics,
    entries,
  }: HabitDetailResponse,
  userId: string,
  clock: HabitClock
): number {
  const { startDate, endDate, periodStart } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  if (isServerPeriod(tracker.targetPeriod, clock)) {
    return currentMember?.currentPeriodTotal ?? 0;
  }
  // West of UTC the person's period is one the server has already closed.
  const closed = currentPeriodMetrics.find(
    (metric) => metric.periodStart === periodStart
  );
  if (closed) return closed.total;
  return aggregateHabitPeriodEntries(
    tracker,
    entries.filter((entry) => entry.userId === userId),
    startDate,
    endDate
  ).total;
}

/** `total` with entries that are still on the phone only. */
export function habitTotalWaiting(
  tracker: HabitTracker,
  total: number,
  waiting: readonly Pick<
    HabitEntry,
    'entryDate' | 'values' | 'note' | 'tags'
  >[],
  clock: HabitClock
): number {
  const { startDate, endDate } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  const entries = waiting.map((content, index): HabitEntry => {
    const value = content.values[tracker.primaryMetricKey];
    return {
      ...content,
      id: String(index),
      wsId: tracker.wsId,
      trackerId: tracker.id,
      userId: '',
      entryKind: tracker.trackingMode,
      occurredAt: null,
      primaryValue:
        typeof value === 'boolean'
          ? Number(value)
          : typeof value === 'number'
            ? value
            : null,
      createdBy: null,
      createdAt: '',
      updatedAt: '',
      member: null,
    };
  });
  const { total: more, entryCount } = aggregateHabitPeriodEntries(
    tracker,
    entries,
    startDate,
    endDate
  );
  if (entryCount === 0) return total;
  return tracker.aggregationStrategy === 'sum' ||
    tracker.aggregationStrategy === 'count_entries'
    ? total + more
    : Math.max(total, more);
}

/** `total` once the entry is deleted, for `detail` that still lists it. */
export function habitTotalWithout(
  { tracker, entries }: HabitDetailResponse,
  entryId: string,
  total: number,
  userId: string,
  clock: HabitClock
): number {
  const { startDate, endDate } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  const sum = (listed: readonly HabitEntry[]) =>
    aggregateHabitPeriodEntries(tracker, listed, startDate, endDate).total;
  const own = entries.filter((entry) => entry.userId === userId);
  const before = sum(own);
  const after = sum(own.filter(({ id }) => id !== entryId));
  if (before === total) return after;
  // The entries listed may not be all that count.
  return tracker.aggregationStrategy === 'sum' ||
    tracker.aggregationStrategy === 'count_entries'
    ? Math.max(0, total + after - before)
    : total;
}

/** That total once `saved` is stored, for `detail` read before it was. */
export function habitTotalWith(
  detail: HabitDetailResponse,
  saved: HabitEntry,
  userId: string,
  clock: HabitClock
): number {
  const { tracker } = detail;
  const { startDate, endDate } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  const sum = (entries: readonly HabitEntry[]) =>
    aggregateHabitPeriodEntries(tracker, entries, startDate, endDate).total;
  const own = detail.entries.filter((entry) => entry.userId === userId);
  const before = sum(own);
  const after = sum([...own.filter(({ id }) => id !== saved.id), saved]);
  const total = habitDetailTotal(detail, userId, clock);
  // The entries listed may not be all that count.
  if (before === total) return after;
  return tracker.aggregationStrategy === 'sum' ||
    tracker.aggregationStrategy === 'count_entries'
    ? total + after - before
    : Math.max(total, after);
}
