// Shared IANA timezone wall-clock resolution and calendar date arithmetic.

import { parseTimestamp, parseTimestampStrict } from './timestamp';

export { parseTimestamp, parseTimestampStrict };

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface WallDateTime extends CalendarDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
}

export interface ZonedDateParts extends CalendarDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  /** ISO day of week: 1 = Monday .. 7 = Sunday. */
  readonly weekday: number;
}

/**
 * How to handle a nonexistent wall-clock time inside a DST spring-forward gap:
 * - `'throw'`: throw `Error('Nonexistent calendar local time')` (Calendar).
 * - `'next-valid'`: resolve forward to the next valid instant on the same calendar day (Tasks / Finance / Time Tracker).
 */
export type NonexistentTimePolicy = 'throw' | 'next-valid';

const MS_PER_DAY = 86_400_000;
const MS_PER_HALF_DAY = 43_200_000;
const MAX_IANA_OFFSET_SPAN_MS = 54_000_000; // 15 hours

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = formatterCache.get(timeZone);
  if (existing !== undefined) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
}

/** ISO day of week (1 = Monday .. 7 = Sunday) for a calendar date. */
export function isoWeekdayOfDate(
  year: number,
  month: number,
  day: number
): number {
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

/** Extracts wall-clock date/time components for `date` in `timeZone`. */
export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const parts = getZonedFormatter(timeZone).formatToParts(date);
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number.parseInt(part.value, 10);
        break;
      case 'month':
        month = Number.parseInt(part.value, 10);
        break;
      case 'day':
        day = Number.parseInt(part.value, 10);
        break;
      case 'hour': {
        const parsed = Number.parseInt(part.value, 10);
        hour = parsed === 24 ? 0 : parsed;
        break;
      }
      case 'minute':
        minute = Number.parseInt(part.value, 10);
        break;
      case 'second':
        second = Number.parseInt(part.value, 10);
        break;
      default:
        break;
    }
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: isoWeekdayOfDate(year, month, day),
  };
}

/** Extracts wall-clock date/time components including milliseconds for `date` in `timeZone`. */
export function getZonedWallDateTime(
  date: Date,
  timeZone: string
): WallDateTime {
  const parts = getZonedParts(date, timeZone);
  const millisecond = ((date.getUTCMilliseconds() % 1000) + 1000) % 1000;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    millisecond,
  };
}

function observedSecondAsUtcMs(utcSecondMs: number, timeZone: string): number {
  const p = getZonedParts(new Date(utcSecondMs), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

function zoneOffsetMsAt(utcSecondMs: number, timeZone: string): number {
  return observedSecondAsUtcMs(utcSecondMs, timeZone) - utcSecondMs;
}

function isSameCalendarDay(
  parts: CalendarDate,
  year: number,
  month: number,
  day: number
): boolean {
  return parts.year === year && parts.month === month && parts.day === day;
}

function findValidSecondOnSameCalendarDay(
  baseTargetMs: number,
  year: number,
  month: number,
  day: number,
  timeZone: string
): number {
  let lo = baseTargetMs - MAX_IANA_OFFSET_SPAN_MS;
  let hi = baseTargetMs + MAX_IANA_OFFSET_SPAN_MS;
  const targetDayStart = Date.UTC(year, month - 1, day, 0, 0, 0);
  const targetNextDayStart = Date.UTC(year, month - 1, day + 1, 0, 0, 0);

  // Locate the first UTC second whose observed wall time is >= baseTargetMs.
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    const obs = observedSecondAsUtcMs(mid, timeZone);
    if (obs < baseTargetMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const hiObs = observedSecondAsUtcMs(hi, timeZone);
  if (hiObs >= targetDayStart && hiObs < targetNextDayStart) {
    return hi;
  }

  // Fallback if a late-night gap crosses into the next calendar day: stay on the requested day.
  let dayLo = baseTargetMs - MAX_IANA_OFFSET_SPAN_MS;
  let dayHi = hi;
  while (dayHi - dayLo > 1000) {
    const mid = Math.floor((dayLo + dayHi) / 2000) * 1000;
    const obs = observedSecondAsUtcMs(mid, timeZone);
    if (obs < targetNextDayStart) {
      dayLo = mid;
    } else {
      dayHi = mid;
    }
  }
  return dayLo;
}

/**
 * Resolves a wall-clock date/time in `timeZone` to a UTC epoch millisecond.
 *
 * - On DST fall-back folds (times occurring twice), returns the first (earlier) occurrence.
 * - On DST spring-forward gaps (nonexistent times):
 *   - `'throw'` throws `Error('Nonexistent calendar local time')`.
 *   - `'next-valid'` resolves forward to the next valid instant without leaving the calendar day.
 */
export function resolveWallTimeToUtcMs(
  wall: {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
    readonly second: number;
    readonly millisecond?: number;
  },
  timeZone: string,
  onNonexistent: NonexistentTimePolicy = 'next-valid'
): number {
  const ms = wall.millisecond ?? 0;
  const baseTargetMs = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second
  );

  // Probe wide enough to straddle any IANA UTC offset (-12h..+14h) and DST transition.
  const probes = [
    baseTargetMs - MS_PER_DAY,
    baseTargetMs - MS_PER_HALF_DAY,
    baseTargetMs,
    baseTargetMs + MS_PER_HALF_DAY,
    baseTargetMs + MS_PER_DAY,
  ];

  const candidateSet = new Set<number>();
  for (const probe of probes) {
    const offset1 = zoneOffsetMsAt(probe, timeZone);
    const cand1 = baseTargetMs - offset1;
    candidateSet.add(cand1);
    const offset2 = zoneOffsetMsAt(cand1, timeZone);
    candidateSet.add(baseTargetMs - offset2);
  }

  const sortedCandidates = Array.from(candidateSet).sort((a, b) => a - b);

  // Pass 1: earliest exact match (selects the first occurrence on fall-back folds).
  for (const candidateMs of sortedCandidates) {
    if (observedSecondAsUtcMs(candidateMs, timeZone) === baseTargetMs) {
      return candidateMs + ms;
    }
  }

  // Pass 2: nonexistent wall time inside a spring-forward gap.
  if (onNonexistent === 'throw') {
    throw new Error('Nonexistent calendar local time');
  }

  for (const candidateMs of sortedCandidates) {
    const parts = getZonedParts(new Date(candidateMs), timeZone);
    const obsMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    if (
      obsMs > baseTargetMs &&
      isSameCalendarDay(parts, wall.year, wall.month, wall.day)
    ) {
      return candidateMs + ms;
    }
  }

  return (
    findValidSecondOnSameCalendarDay(
      baseTargetMs,
      wall.year,
      wall.month,
      wall.day,
      timeZone
    ) + ms
  );
}

/**
 * Resolves a wall-clock date/time in `timeZone` to a UTC epoch millisecond.
 * On spring-forward gaps, defaults to `'next-valid'` (first valid instant after the gap).
 * On fall-back folds, always returns the earlier (first) occurrence.
 */
export function zonedDateTimeUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
  onNonexistent: NonexistentTimePolicy = 'next-valid'
): number {
  return resolveWallTimeToUtcMs(
    { year, month, day, hour, minute, second, millisecond: 0 },
    timeZone,
    onNonexistent
  );
}

/** UTC epoch millisecond of local 00:00:00 (or first valid instant of the day) in `timeZone`. */
export function zonedMidnightUtcMs(
  year: number,
  month: number,
  day: number,
  timeZone: string
): number {
  return zonedDateTimeUtcMs(year, month, day, 0, 0, 0, timeZone, 'next-valid');
}

/** Adds whole calendar days without DST skew. */
export function addCalendarDays(
  date: CalendarDate,
  deltaDays: number
): CalendarDate {
  const shifted = new Date(
    Date.UTC(date.year, date.month - 1, date.day + deltaDays)
  );
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Adds whole calendar months (normalized via Date.UTC). */
export function addCalendarMonths(
  date: CalendarDate,
  deltaMonths: number
): CalendarDate {
  const shifted = new Date(
    Date.UTC(date.year, date.month - 1 + deltaMonths, date.day)
  );
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Number of days in a given year/month (1-indexed month). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Signed calendar day difference `a - b` in whole days (DST-independent). */
export function calendarDayDiff(a: CalendarDate, b: CalendarDate): number {
  const aUtc = Date.UTC(a.year, a.month - 1, a.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((aUtc - bUtc) / MS_PER_DAY);
}

/** Compares two calendar dates: negative if a < b, 0 if equal, positive if a > b. */
export function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  if (a.year !== b.year) return a.year < b.year ? -1 : 1;
  if (a.month !== b.month) return a.month < b.month ? -1 : 1;
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  return 0;
}

/** Formats a calendar date as `YYYY-MM-DD`. */
export function formatDateKey(date: CalendarDate): string {
  const y = String(date.year).padStart(4, '0');
  const m = String(date.month).padStart(2, '0');
  const d = String(date.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Parses `YYYY-MM-DD` (or ISO string starting with `YYYY-MM-DD`) into a CalendarDate. */
export function parseDateKey(raw: string): CalendarDate | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(trimmed);
  if (!match) return null;
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return null;
  }
  return { year, month, day };
}
