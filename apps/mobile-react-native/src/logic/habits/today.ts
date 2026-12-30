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
  HabitTargetPeriod,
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

/** The server's day or week: it starts and ends periods by UTC. */
const serverPeriod = (period: HabitTargetPeriod, now: Date) =>
  getCurrentHabitPeriod(period, now, 'UTC').period;

/**
 * What the person logged in their current day or week, or null when only the
 * habit's own entries can tell. The server's total is for its UTC period, which
 * differs from the person's for the hours between their midnight and UTC's.
 */
export function habitCardTotal(
  { tracker, currentMember }: HabitCardSummary,
  clock: HabitClock
): number | null {
  if (!currentMember) return 0;
  const { periodStart, startDate } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  if (
    serverPeriod(tracker.targetPeriod, clock.now).periodStart === periodStart
  ) {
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

/** The same total from one habit's details, which always suffice. */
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
  if (
    serverPeriod(tracker.targetPeriod, clock.now).periodStart === periodStart
  ) {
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
