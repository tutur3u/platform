// Matches apps/mobile/lib/features/time_tracker/utils/history_period.dart and widgets/history_tab.dart

import type { FirstDayOfWeek } from '../shared/firstDayOfWeek';
import {
  addCalendarDays,
  addCalendarMonths,
  formatDateKey,
  getZonedParts,
  parseTimestamp,
  zonedMidnightUtcMs,
  type CalendarDate,
} from '../shared/zonedTime';
import {
  computeSessionElapsedMs,
  resolveSessionActiveIntervals,
  type UtcInterval,
} from './elapsed';
import type {
  HistoryViewMode,
  TimeTrackingBreak,
  TimeTrackingSession,
} from './types';

export type { FirstDayOfWeek };
/** ISO day of week: 1 = Monday .. 7 = Sunday. */
export type IsoFirstDayOfWeek = FirstDayOfWeek;

export interface ZonedPeriodBounds {
  readonly mode: HistoryViewMode;
  readonly startDate: CalendarDate;
  readonly endDateExclusive: CalendarDate;
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * Computes half-open UTC bounds `[startMs, endMs)` for day, week, or month
 * containing `anchor` in `timeZone`. Respects DST (23h / 25h days) and
 * configurable `firstDayOfWeek` (ISO 1=Mon..7=Sun).
 */
export function getTimeTrackerPeriodBounds(
  mode: HistoryViewMode,
  anchor: Date,
  timeZone: string,
  firstDayOfWeek: IsoFirstDayOfWeek = 1
): ZonedPeriodBounds {
  const parts = getZonedParts(anchor, timeZone);
  const anchorDate: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };

  let startDate: CalendarDate;
  let endDateExclusive: CalendarDate;

  switch (mode) {
    case 'day':
      startDate = anchorDate;
      endDateExclusive = addCalendarDays(anchorDate, 1);
      break;
    case 'week': {
      const offset = (parts.weekday - firstDayOfWeek + 7) % 7;
      startDate = addCalendarDays(anchorDate, -offset);
      endDateExclusive = addCalendarDays(startDate, 7);
      break;
    }
    case 'month':
      startDate = { year: anchorDate.year, month: anchorDate.month, day: 1 };
      endDateExclusive = addCalendarMonths(startDate, 1);
      break;
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }

  return {
    mode,
    startDate,
    endDateExclusive,
    startMs: zonedMidnightUtcMs(
      startDate.year,
      startDate.month,
      startDate.day,
      timeZone
    ),
    endMs: zonedMidnightUtcMs(
      endDateExclusive.year,
      endDateExclusive.month,
      endDateExclusive.day,
      timeZone
    ),
  };
}

/** Clips a session's active (non-paused) duration to half-open UTC `bounds`. */
export function clipSessionToBoundsMs(
  session: TimeTrackingSession,
  bounds: UtcInterval,
  now: Date,
  breaks: readonly TimeTrackingBreak[] = []
): number {
  if (bounds.endMs <= bounds.startMs) return 0;
  const segments = resolveSessionActiveIntervals(session, now, breaks);
  let total = 0;
  for (const seg of segments) {
    const start = Math.max(seg.startMs, bounds.startMs);
    const end = Math.min(seg.endMs, bounds.endMs);
    if (end > start) {
      total += end - start;
    }
  }
  return total;
}

/** Sums clipped active milliseconds for all sessions within `bounds`. */
export function sumSessionsInBoundsMs(
  sessions: readonly TimeTrackingSession[],
  bounds: UtcInterval,
  now: Date,
  breaksBySessionId: Readonly<Record<string, readonly TimeTrackingBreak[]>> = {}
): number {
  let total = 0;
  for (const session of sessions) {
    const breaks = breaksBySessionId[session.id] ?? [];
    total += clipSessionToBoundsMs(session, bounds, now, breaks);
  }
  return total;
}

export interface PeriodTotalsSummary {
  readonly todayMs: number;
  readonly weekMs: number;
  readonly monthMs: number;
  readonly dayBounds: ZonedPeriodBounds;
  readonly weekBounds: ZonedPeriodBounds;
  readonly monthBounds: ZonedPeriodBounds;
}

/** Computes day, week, and month active totals clipped to zoned boundaries at `now`. */
export function computePeriodTotals(
  sessions: readonly TimeTrackingSession[],
  now: Date,
  timeZone: string,
  options: {
    readonly firstDayOfWeek?: IsoFirstDayOfWeek;
    readonly breaksBySessionId?: Readonly<
      Record<string, readonly TimeTrackingBreak[]>
    >;
  } = {}
): PeriodTotalsSummary {
  const firstDay = options.firstDayOfWeek ?? 1;
  const breaksMap = options.breaksBySessionId ?? {};
  const dayBounds = getTimeTrackerPeriodBounds('day', now, timeZone, firstDay);
  const weekBounds = getTimeTrackerPeriodBounds(
    'week',
    now,
    timeZone,
    firstDay
  );
  const monthBounds = getTimeTrackerPeriodBounds(
    'month',
    now,
    timeZone,
    firstDay
  );

  return {
    todayMs: sumSessionsInBoundsMs(sessions, dayBounds, now, breaksMap),
    weekMs: sumSessionsInBoundsMs(sessions, weekBounds, now, breaksMap),
    monthMs: sumSessionsInBoundsMs(sessions, monthBounds, now, breaksMap),
    dayBounds,
    weekBounds,
    monthBounds,
  };
}

export interface DailySplitSlice {
  readonly dateKey: string;
  readonly date: CalendarDate;
  readonly durationMs: number;
}

/**
 * Splits a session across zoned calendar days (handling midnight crossings,
 * leap days, year boundaries, and DST transitions).
 */
export function splitSessionByZonedDay(
  session: TimeTrackingSession,
  now: Date,
  timeZone: string,
  breaks: readonly TimeTrackingBreak[] = []
): DailySplitSlice[] {
  const segments = resolveSessionActiveIntervals(session, now, breaks);
  if (segments.length === 0) return [];

  const totals = new Map<string, { date: CalendarDate; durationMs: number }>();
  for (const seg of segments) {
    let cursorMs = seg.startMs;
    while (cursorMs < seg.endMs) {
      const parts = getZonedParts(new Date(cursorMs), timeZone);
      const dayDate: CalendarDate = {
        year: parts.year,
        month: parts.month,
        day: parts.day,
      };
      const nextDate = addCalendarDays(dayDate, 1);
      const nextMidnightMs = zonedMidnightUtcMs(
        nextDate.year,
        nextDate.month,
        nextDate.day,
        timeZone
      );
      const sliceEndMs = Math.min(seg.endMs, nextMidnightMs);
      const delta = sliceEndMs - cursorMs;
      if (delta <= 0) break;

      const key = formatDateKey(dayDate);
      const existing = totals.get(key);
      if (existing !== undefined) {
        existing.durationMs += delta;
      } else {
        totals.set(key, { date: dayDate, durationMs: delta });
      }
      cursorMs = sliceEndMs;
    }
  }

  return Array.from(totals.entries()).map(([dateKey, value]) => ({
    dateKey,
    date: value.date,
    durationMs: value.durationMs,
  }));
}

export interface HistoryDayGroup {
  /** `YYYY-MM-DD` in `timeZone`, or `'unknown'` when `startTime` is null. */
  readonly dateKey: string;
  readonly date: CalendarDate | null;
  readonly sessions: readonly TimeTrackingSession[];
  readonly totalDurationMs: number;
}

/**
 * Groups history sessions by the zoned calendar day of `startTime` (or
 * `'unknown'` when missing), preserving group encounter order from `sessions`.
 */
export function groupHistorySessionsByDay(
  sessions: readonly TimeTrackingSession[],
  now: Date,
  timeZone: string,
  breaksBySessionId: Readonly<Record<string, readonly TimeTrackingBreak[]>> = {}
): HistoryDayGroup[] {
  const groups = new Map<
    string,
    {
      date: CalendarDate | null;
      sessions: TimeTrackingSession[];
      totalDurationMs: number;
    }
  >();

  for (const session of sessions) {
    const start = parseTimestamp(session.startTime);
    const breaks = breaksBySessionId[session.id] ?? [];
    const durationMs = computeSessionElapsedMs(session, now, breaks);

    if (start === null) {
      const existing = groups.get('unknown');
      if (existing !== undefined) {
        existing.sessions.push(session);
        existing.totalDurationMs += durationMs;
      } else {
        groups.set('unknown', {
          date: null,
          sessions: [session],
          totalDurationMs: durationMs,
        });
      }
      continue;
    }

    const parts = getZonedParts(start, timeZone);
    const date: CalendarDate = {
      year: parts.year,
      month: parts.month,
      day: parts.day,
    };
    const key = formatDateKey(date);
    const existing = groups.get(key);
    if (existing !== undefined) {
      existing.sessions.push(session);
      existing.totalDurationMs += durationMs;
    } else {
      groups.set(key, {
        date,
        sessions: [session],
        totalDurationMs: durationMs,
      });
    }
  }

  return Array.from(groups.entries()).map(([dateKey, group]) => ({
    dateKey,
    date: group.date,
    sessions: group.sessions,
    totalDurationMs: group.totalDurationMs,
  }));
}
