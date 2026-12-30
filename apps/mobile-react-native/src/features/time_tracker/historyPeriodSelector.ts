import { getMessages, type Locale } from '../../l10n';
import {
  firstDayOfWeekToJsIndex,
  normalizeFirstDayOfWeek,
  resolveFirstDayOfWeek,
  type FirstDayOfWeek,
  type FirstDayOfWeekPreference,
} from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarDays,
  compareCalendarDates,
  daysInMonth,
  formatDateKey,
  getZonedParts,
  isoWeekdayOfDate,
  parseDateKey,
  parseTimestamp,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import {
  formatHeatmapMonthShort,
  formatHeatmapMonthYear,
} from './partsHelpers';
import type { TimeStatsPeriod } from './types';

export type HistoryPeriodViewMode = TimeStatsPeriod;

/** Minimum selectable year matching Flutter's `HistoryPeriodSelectorSheet`. */
export const HISTORY_PERIOD_MIN_YEAR = 2020;

/** Maximum year for week/month/year steppers matching Flutter's `.clamp(2020, 9999)`. */
export const HISTORY_PERIOD_MAX_YEAR = 9999;

/** Day picker upper bound offset matching Flutter's `DateTime(now.year + 5, 12, 31)`. */
export const HISTORY_PERIOD_DAY_MAX_YEARS_AHEAD = 5;

/** Number of years displayed per page in the 3x4 year grid. */
export const HISTORY_PERIOD_YEAR_PAGE_SIZE = 12;

export const HISTORY_PERIOD_FIRST_DATE: CalendarDate = {
  year: HISTORY_PERIOD_MIN_YEAR,
  month: 1,
  day: 1,
};

function isValidCalendarDate(value: CalendarDate): boolean {
  if (
    !Number.isInteger(value.year) ||
    !Number.isInteger(value.month) ||
    !Number.isInteger(value.day)
  ) {
    return false;
  }
  if (value.month < 1 || value.month > 12) return false;
  return value.day >= 1 && value.day <= daysInMonth(value.year, value.month);
}

/** Resolves the current calendar date (`year`, `month`, `day`) in `timeZone`. */
export function getZonedTodayDate(now: Date, timeZone: string): CalendarDate {
  const parts = getZonedParts(now, timeZone);
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
}

/** Upper selectable date bound in day mode (`(today.year + 5)-12-31`). */
export function getHistoryDayLastDate(today: CalendarDate): CalendarDate {
  return {
    year: Math.min(
      HISTORY_PERIOD_MAX_YEAR,
      today.year + HISTORY_PERIOD_DAY_MAX_YEARS_AHEAD
    ),
    month: 12,
    day: 31,
  };
}

/**
 * Resolves an anchor date (`YYYY-MM-DD`, ISO-8601 timestamp, or `CalendarDate`)
 * into a calendar date in `timeZone` without calling `Date.parse` or `new Date(text)`.
 */
export function resolveAnchorCalendarDate(
  raw: string | CalendarDate | null | undefined,
  timeZone: string,
  fallbackToday: CalendarDate
): CalendarDate {
  if (raw === null || raw === undefined) {
    return fallbackToday;
  }

  if (typeof raw !== 'string') {
    return isValidCalendarDate(raw) ? { ...raw } : fallbackToday;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return fallbackToday;
  }

  if (trimmed.includes('T') || trimmed.includes('t') || trimmed.includes(' ')) {
    const parsedInstant = parseTimestamp(trimmed);
    if (parsedInstant !== null) {
      const parts = getZonedParts(parsedInstant, timeZone);
      return { year: parts.year, month: parts.month, day: parts.day };
    }
  }

  const parsedDate = parseDateKey(trimmed);
  return parsedDate ?? fallbackToday;
}

/** Clamps a calendar date into `[2020-01-01, (today.year + 5)-12-31]`. */
export function clampHistoryDayDate(
  date: CalendarDate,
  today: CalendarDate
): CalendarDate {
  const lastDate = getHistoryDayLastDate(today);
  if (compareCalendarDates(date, HISTORY_PERIOD_FIRST_DATE) < 0) {
    return HISTORY_PERIOD_FIRST_DATE;
  }
  if (compareCalendarDates(date, lastDate) > 0) {
    return lastDate;
  }
  return date;
}

/** Clamps a calendar year/month into `[2020-01, 9999-12]` for week/month pickers. */
export function clampHistoryMonthYear(date: CalendarDate): {
  readonly year: number;
  readonly month: number;
} {
  if (date.year < HISTORY_PERIOD_MIN_YEAR) {
    return { year: HISTORY_PERIOD_MIN_YEAR, month: 1 };
  }
  if (date.year > HISTORY_PERIOD_MAX_YEAR) {
    return { year: HISTORY_PERIOD_MAX_YEAR, month: 12 };
  }
  return {
    year: date.year,
    month: Math.max(1, Math.min(12, date.month)),
  };
}

/**
 * Computes the 12-year page start matching Flutter's `HistoryPeriodSelectorSheet`:
 * `((year - 1) ~/ 12) * 12 + 1`, clamped at `>= 2020`.
 */
export function computeYearPageStart(year: number): number {
  const rawStart =
    Math.floor((year - 1) / HISTORY_PERIOD_YEAR_PAGE_SIZE) *
      HISTORY_PERIOD_YEAR_PAGE_SIZE +
    1;
  const maxStart =
    HISTORY_PERIOD_MAX_YEAR - (HISTORY_PERIOD_YEAR_PAGE_SIZE - 1);
  return Math.max(HISTORY_PERIOD_MIN_YEAR, Math.min(maxStart, rawStart));
}

/** Resolves effective ISO first day of week (`1` = Mon .. `7` = Sun). */
export function resolveHistoryFirstDayOfWeek(options: {
  readonly firstDayOfWeek?: FirstDayOfWeek;
  readonly userFirstDayOfWeek?: FirstDayOfWeekPreference;
  readonly workspaceFirstDayOfWeek?: FirstDayOfWeekPreference;
  readonly locale: Locale;
}): FirstDayOfWeek {
  if (options.firstDayOfWeek !== undefined) {
    return normalizeFirstDayOfWeek(options.firstDayOfWeek);
  }
  return resolveFirstDayOfWeek(
    options.userFirstDayOfWeek ?? 'auto',
    options.workspaceFirstDayOfWeek ?? 'auto',
    options.locale
  );
}

/** Returns the start date of the week containing `date`, aligned to `firstDayOfWeek`. */
export function getWeekStartDate(
  date: CalendarDate,
  firstDayOfWeek: FirstDayOfWeek
): CalendarDate {
  const weekday = isoWeekdayOfDate(date.year, date.month, date.day);
  const offset = (weekday - firstDayOfWeek + 7) % 7;
  return addCalendarDays(date, -offset);
}

export interface HistoryWeekChoice {
  readonly start: CalendarDate;
  readonly end: CalendarDate;
  readonly dateKey: string;
}

/**
 * Lists every week intersecting `(year, month)`, starting on `firstDayOfWeek`,
 * matching Flutter's `_weekStartsForMonth`.
 */
export function getWeekStartsForMonth(
  year: number,
  month: number,
  firstDayOfWeek: FirstDayOfWeek
): readonly HistoryWeekChoice[] {
  const monthStart: CalendarDate = { year, month, day: 1 };
  const monthEnd: CalendarDate = {
    year,
    month,
    day: daysInMonth(year, month),
  };
  const choices: HistoryWeekChoice[] = [];
  let cursor = getWeekStartDate(monthStart, firstDayOfWeek);
  while (compareCalendarDates(cursor, monthEnd) <= 0) {
    choices.push({
      start: cursor,
      end: addCalendarDays(cursor, 6),
      dateKey: formatDateKey(cursor),
    });
    cursor = addCalendarDays(cursor, 7);
  }
  return choices;
}

/** Builds a 7-column calendar matrix of `CalendarDate | null` for `(year, month)`. */
export function getMonthCalendarRows(
  year: number,
  month: number,
  firstDayOfWeek: FirstDayOfWeek
): readonly (readonly (CalendarDate | null)[])[] {
  const totalDays = daysInMonth(year, month);
  const firstWeekday = isoWeekdayOfDate(year, month, 1);
  const leadingBlanks = (firstWeekday - firstDayOfWeek + 7) % 7;

  const cells: (CalendarDate | null)[] = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push({ year, month, day });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  const rows: (CalendarDate | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    rows.push(cells.slice(i, i + 7));
  }
  return rows;
}

/** Returns localized 2-letter weekday headers ordered starting at `firstDayOfWeek`. */
export function getOrderedWeekdayLabels(
  firstDayOfWeek: FirstDayOfWeek,
  locale: Locale
): readonly string[] {
  const m = getMessages(locale);
  const sundayFirst = [
    m.timerHeatmapSun,
    m.timerHeatmapMon,
    m.timerHeatmapTue,
    m.timerHeatmapWed,
    m.timerHeatmapThu,
    m.timerHeatmapFri,
    m.timerHeatmapSat,
  ];
  const startIndex = firstDayOfWeekToJsIndex(firstDayOfWeek);
  return Array.from(
    { length: 7 },
    (_, idx) => sundayFirst[(startIndex + idx) % 7] ?? ''
  );
}

/** Formats a month heading (`December 2026` in EN, `Tháng 12 2026` in VI). */
export function formatPeriodMonthYear(
  year: number,
  month: number,
  locale: Locale
): string {
  return formatHeatmapMonthYear({ year, month }, locale);
}

/** Formats a short month cell label (`Dec` in EN, `Thg 12` in VI). */
export function formatPeriodMonthShort(month: number, locale: Locale): string {
  return formatHeatmapMonthShort(month, locale, false);
}

/** Formats a short month + day label (`Dec 21` in EN, `21 Thg 12` in VI). */
export function formatPeriodMonthDay(
  date: CalendarDate,
  locale: Locale
): string {
  const monthShort = formatPeriodMonthShort(date.month, locale);
  return locale === 'vi'
    ? `${date.day} ${monthShort}`
    : `${monthShort} ${date.day}`;
}

/** Formats a week range label matching Flutter's `MMMd – MMMd`. */
export function formatPeriodWeekRange(
  start: CalendarDate,
  end: CalendarDate,
  locale: Locale
): string {
  return `${formatPeriodMonthDay(start, locale)} – ${formatPeriodMonthDay(end, locale)}`;
}
