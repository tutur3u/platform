import { formatDateKey } from '../shared/zonedTime';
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
 * What the person logged in their day or week, as the server counted it for the
 * day the answer was asked for.
 */
export const habitTotal = ({
  currentMember,
}: Pick<HabitCardSummary, 'currentMember'>): number =>
  currentMember?.currentPeriodTotal ?? 0;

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
  const total = habitTotal(detail);
  // The entries listed may not be all that count.
  if (before === total) return after;
  return tracker.aggregationStrategy === 'sum' ||
    tracker.aggregationStrategy === 'count_entries'
    ? total + after - before
    : Math.max(total, after);
}
