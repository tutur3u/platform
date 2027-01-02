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

type EntryContent = Pick<HabitEntry, 'entryDate' | 'values' | 'note' | 'tags'>;

/** How an entry will look once the server has it. */
function unsentEntry(
  tracker: HabitTracker,
  content: EntryContent,
  id = '',
  at = ''
): HabitEntry {
  const value = content.values[tracker.primaryMetricKey];
  return {
    ...content,
    id,
    wsId: tracker.wsId,
    trackerId: tracker.id,
    userId: '',
    entryKind: tracker.trackingMode,
    occurredAt: at || null,
    primaryValue:
      typeof value === 'boolean'
        ? Number(value)
        : typeof value === 'number'
          ? value
          : null,
    createdBy: null,
    createdAt: at,
    updatedAt: at,
    member: null,
  };
}

/** Entries that are still on the phone only, as if the server had them. */
export const waitingAsEntries = (
  tracker: HabitTracker,
  waiting: readonly {
    readonly key: string;
    readonly content: EntryContent;
    readonly loggedAt: string;
  }[]
): HabitEntry[] =>
  waiting.map(({ key, content, loggedAt }) =>
    unsentEntry(tracker, content, key, loggedAt)
  );

/** `total` with entries that are still on the phone only. */
export function habitTotalWaiting(
  tracker: HabitTracker,
  total: number,
  waiting: readonly EntryContent[],
  clock: HabitClock
): number {
  const { startDate, endDate } = currentHabitPeriod(
    tracker.targetPeriod,
    clock
  );
  const { total: more, entryCount } = aggregateHabitPeriodEntries(
    tracker,
    waiting.map((content) => unsentEntry(tracker, content)),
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

/** True when `day` counts towards the same day or week as now. */
export function isCurrentPeriod(
  period: HabitTracker['targetPeriod'],
  day: string,
  clock: HabitClock
): boolean {
  const { periodStart, periodEnd } = currentHabitPeriod(period, clock);
  return day >= periodStart && day <= periodEnd;
}
