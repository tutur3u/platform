import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import type { StackedSession, ViewMode } from './session-types';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isoWeek);

const DAY_KEY_FORMAT = 'YYYY-MM-DD';

/** The calendar day of a dayjs value in its own time zone, as YYYY-MM-DD. */
export function toDayKey(date: dayjs.Dayjs): string {
  return date.format(DAY_KEY_FORMAT);
}

/**
 * The key a stack is grouped under: its day, or the Monday of its week in the
 * month view. ISO dates sort in calendar order, also across a new year.
 */
export function getSessionGroupKey(
  stack: Pick<StackedSession, 'displayDate' | 'firstStartTime'>,
  viewMode: ViewMode,
  timeZone: string
): string {
  const day =
    stack.displayDate ?? toDayKey(dayjs.utc(stack.firstStartTime).tz(timeZone));

  return viewMode === 'month'
    ? toDayKey(dayjs.utc(day).startOf('isoWeek'))
    : day;
}

// A day key has no time zone, so it is read and written in UTC.
function formatDayKey(
  dayKey: string,
  locale: string,
  options: Intl.DateTimeFormatOptions
): string {
  return new Intl.DateTimeFormat(locale, {
    ...options,
    timeZone: 'UTC',
  }).format(new Date(`${dayKey}T00:00:00Z`));
}

/** "Wednesday, December 23, 2026" */
export function formatDayHeading(dayKey: string, locale: string): string {
  return formatDayKey(dayKey, locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "December 23, 2026" */
export function formatLongDay(dayKey: string, locale: string): string {
  return formatDayKey(dayKey, locale, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "December 2026" */
export function formatMonth(dayKey: string, locale: string): string {
  return formatDayKey(dayKey, locale, { month: 'long', year: 'numeric' });
}

/** "Wed" */
export function formatShortWeekday(dayKey: string, locale: string): string {
  return formatDayKey(dayKey, locale, { weekday: 'short' });
}

/** "Dec 21 - Dec 27", for the week that starts on the given Monday. */
export function formatWeek(
  mondayKey: string,
  locale: string,
  { withYear = false }: { withYear?: boolean } = {}
): string {
  const sundayKey = toDayKey(dayjs.utc(mondayKey).add(6, 'day'));
  const start = formatDayKey(mondayKey, locale, {
    month: 'short',
    day: 'numeric',
  });
  const end = formatDayKey(sundayKey, locale, {
    month: 'short',
    day: 'numeric',
    year: withYear ? 'numeric' : undefined,
  });

  return `${start} - ${end}`;
}

/** "Dec 23", or "Dec 23, 2026" with the year. */
export function formatShortDate(
  date: dayjs.Dayjs,
  locale: string,
  timeZone: string,
  { withYear = false }: { withYear?: boolean } = {}
): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: withYear ? 'numeric' : undefined,
    timeZone,
  }).format(date.toDate());
}

/** "5:00 PM" */
export function formatTime(
  date: dayjs.Dayjs,
  locale: string,
  timeZone: string
): string {
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(date.toDate());
}

/** "Dec 23, 5:00 PM" */
export function formatShortDateTime(
  date: dayjs.Dayjs,
  locale: string,
  timeZone: string
): string {
  const day = formatShortDate(date, locale, timeZone);
  return `${day}, ${formatTime(date, locale, timeZone)}`;
}
