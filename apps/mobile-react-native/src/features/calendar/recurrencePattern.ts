import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  CALENDAR_RECURRENCE_WEEKDAYS,
  type CalendarDay,
  type CalendarRecurrenceFrequency,
  type CalendarRecurrenceRule,
  type CalendarRecurrenceWeekday,
  type FirstDayIndex,
  type FirstDayOfWeek,
  type WallDateTime,
} from '../../logic/calendar/types';
import { getWeekStartDay } from '../../logic/calendar/ranges';
import {
  compareCalendarDays,
  makeWallDateTime,
} from '../../logic/calendar/wall-time';
import { normalizeFirstDayOfWeek } from '../../logic/shared/firstDayOfWeek';
import {
  addCalendarDays,
  compareCalendarDates,
  daysInMonth,
  formatDateKey,
  getZonedWallDateTime,
  isoWeekdayOfDate,
  resolveWallTimeToUtcMs,
  type NonexistentTimePolicy,
} from '../../logic/shared/zonedTime';
import type {
  CalendarRecurrencePattern,
  RecurrenceOccurrence,
} from './partsTypes';

export const MIN_RECURRENCE_INTERVAL = 1;
export const MAX_RECURRENCE_INTERVAL = 1000;
export const MIN_RECURRENCE_COUNT = 1;
export const MAX_RECURRENCE_COUNT = 10_000;
export const MIN_RECURRENCE_MONTH_DAY = 1;
export const MAX_RECURRENCE_MONTH_DAY = 31;
export const MIN_RECURRENCE_YEAR = 2020;
export const MAX_RECURRENCE_YEAR = 2100;

const DEFAULT_MAX_OCCURRENCES = 200;
const MAX_SCAN_STEPS = 4000;

function pad2(value: number): string {
  return String(Math.trunc(value)).padStart(2, '0');
}

function pad4(value: number): string {
  return String(Math.trunc(value)).padStart(4, '0');
}

export function weekdayCodeForCalendarDay(
  day: CalendarDay
): CalendarRecurrenceWeekday {
  const iso = isoWeekdayOfDate(day.year, day.month, day.day);
  return CALENDAR_RECURRENCE_WEEKDAYS[iso - 1] ?? 'MO';
}

export function weekdayCodeToIso(
  code: CalendarRecurrenceWeekday
): FirstDayOfWeek {
  const idx = CALENDAR_RECURRENCE_WEEKDAYS.indexOf(code);
  return (idx >= 0 ? idx + 1 : 1) as FirstDayOfWeek;
}

export function isoToWeekdayCode(
  day: FirstDayOfWeek | FirstDayIndex
): CalendarRecurrenceWeekday {
  const iso = normalizeFirstDayOfWeek(day);
  return CALENDAR_RECURRENCE_WEEKDAYS[iso - 1] ?? 'MO';
}

export function weekIndexForCalendarDay(day: CalendarDay): number {
  const index = Math.ceil(day.day / 7);
  return index > 4 ? -1 : index;
}

export function formatRecurrenceLocalDateTime(wall: WallDateTime): string {
  return `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)}T${pad2(wall.hour)}:${pad2(wall.minute)}:${pad2(wall.second)}`;
}

export function parseRecurrenceLocalDateTime(local: string): WallDateTime {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      local.trim()
    );
  if (!match) {
    throw new Error(`Invalid local recurrence timestamp: ${local}`);
  }
  return makeWallDateTime(
    Number.parseInt(match[1] ?? '0', 10),
    Number.parseInt(match[2] ?? '1', 10),
    Number.parseInt(match[3] ?? '1', 10),
    Number.parseInt(match[4] ?? '0', 10),
    Number.parseInt(match[5] ?? '0', 10),
    Number.parseInt(match[6] ?? '0', 10)
  );
}

/**
 * Parses a positive integer entered in recurrence numeric fields.
 * Returns `0` for blank or malformed text so validation rejects it cleanly.
 */
export function parseRecurrencePositiveInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return 0;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export function createInitialRecurrencePattern(
  start: WallDateTime,
  weekStartsOn: CalendarRecurrenceWeekday | null = null
): CalendarRecurrencePattern {
  return {
    frequency: 'weekly',
    interval: 1,
    weekdays: [weekdayCodeForCalendarDay(start)],
    byWeekday: false,
    monthDay: start.day,
    weekIndex: weekIndexForCalendarDay(start),
    month: start.month,
    weekStartsOn,
    monthDayOverflow: 'skip',
    endType: 'never',
    count: 10,
    until: null,
  };
}

function parseWeekdayCode(
  raw: string | null | undefined
): CalendarRecurrenceWeekday | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  return (CALENDAR_RECURRENCE_WEEKDAYS as readonly string[]).includes(upper)
    ? (upper as CalendarRecurrenceWeekday)
    : null;
}

export function recurrencePatternFromRule(
  rule: CalendarRecurrenceRule,
  start: WallDateTime
): CalendarRecurrencePattern {
  return {
    frequency: rule.frequency,
    interval: rule.interval,
    weekdays: rule.weekdays ?? [weekdayCodeForCalendarDay(start)],
    byWeekday: rule.weekIndex !== null,
    monthDay: rule.monthDay ?? start.day,
    weekIndex: rule.weekIndex ?? weekIndexForCalendarDay(start),
    month: rule.month ?? start.month,
    weekStartsOn: parseWeekdayCode(rule.weekStartsOn),
    monthDayOverflow: rule.monthDayOverflow ?? 'skip',
    endType: rule.endType,
    count: rule.count ?? 10,
    until:
      rule.until === null ? null : parseRecurrenceLocalDateTime(rule.until),
  };
}

export function recurrencePatternUsesWeekdays(
  pattern: CalendarRecurrencePattern
): boolean {
  return (
    pattern.frequency === 'weekly' ||
    ((pattern.frequency === 'monthly' || pattern.frequency === 'yearly') &&
      pattern.byWeekday)
  );
}

export function followRecurrenceStart(
  pattern: CalendarRecurrencePattern,
  previous: WallDateTime,
  next: WallDateTime
): CalendarRecurrencePattern {
  const previousDay = weekdayCodeForCalendarDay(previous);
  return {
    ...pattern,
    weekdays:
      pattern.weekdays.length === 1 && pattern.weekdays[0] === previousDay
        ? [weekdayCodeForCalendarDay(next)]
        : pattern.weekdays,
    monthDay: pattern.monthDay === previous.day ? next.day : pattern.monthDay,
    weekIndex:
      pattern.weekIndex === weekIndexForCalendarDay(previous)
        ? weekIndexForCalendarDay(next)
        : pattern.weekIndex,
    month: pattern.month === previous.month ? next.month : pattern.month,
  };
}

export function buildRecurrenceRuleFromPattern(
  pattern: CalendarRecurrencePattern,
  timeZone: string
): CalendarRecurrenceRule {
  const isMonthlyOrYearly =
    pattern.frequency === 'monthly' || pattern.frequency === 'yearly';
  const usesWeekdays = recurrencePatternUsesWeekdays(pattern);
  const selectedSet = new Set(pattern.weekdays);

  return {
    frequency: pattern.frequency,
    interval: pattern.interval,
    timeZone,
    weekStartsOn: pattern.frequency === 'weekly' ? pattern.weekStartsOn : null,
    weekdays: usesWeekdays
      ? CALENDAR_RECURRENCE_WEEKDAYS.filter((day) => selectedSet.has(day))
      : null,
    monthDay: isMonthlyOrYearly && !pattern.byWeekday ? pattern.monthDay : null,
    monthDayOverflow:
      isMonthlyOrYearly && !pattern.byWeekday ? pattern.monthDayOverflow : null,
    weekIndex:
      isMonthlyOrYearly && pattern.byWeekday ? pattern.weekIndex : null,
    month: pattern.frequency === 'yearly' ? pattern.month : null,
    endType: pattern.endType,
    count: pattern.endType === 'count' ? pattern.count : null,
    until:
      pattern.endType === 'until' && pattern.until !== null
        ? formatDateKey(pattern.until)
        : null,
  };
}

/**
 * Earliest matching ordinal weekday day-of-month (`1..daysInMonth`) for
 * relative monthly/yearly rules. Supports `weekIndex` `1..4` and `-1` (last).
 */
export function earliestOrdinalWeekdayInMonth(
  year: number,
  month: number,
  weekdays: readonly CalendarRecurrenceWeekday[],
  weekIndex: number
): number | null {
  if (weekdays.length === 0) return null;
  if (weekIndex !== -1 && (weekIndex < 1 || weekIndex > 4)) return null;

  const firstWeekday = isoWeekdayOfDate(year, month, 1);
  const last = daysInMonth(year, month);
  const lastWeekday = isoWeekdayOfDate(year, month, last);
  let earliest = Number.POSITIVE_INFINITY;

  for (const code of weekdays) {
    const targetIso = weekdayCodeToIso(code);
    const candidate =
      weekIndex === -1
        ? last - ((lastWeekday - targetIso + 7) % 7)
        : 1 + ((targetIso - firstWeekday + 7) % 7) + (weekIndex - 1) * 7;
    if (candidate >= 1 && candidate <= last && candidate < earliest) {
      earliest = candidate;
    }
  }

  return Number.isFinite(earliest) ? earliest : null;
}

export function isRecurrencePatternValidFor(
  pattern: CalendarRecurrencePattern,
  start: WallDateTime
): boolean {
  const isMonthlyOrYearly =
    pattern.frequency === 'monthly' || pattern.frequency === 'yearly';

  if (
    !Number.isInteger(pattern.interval) ||
    pattern.interval < MIN_RECURRENCE_INTERVAL ||
    pattern.interval > MAX_RECURRENCE_INTERVAL
  ) {
    return false;
  }
  if (recurrencePatternUsesWeekdays(pattern) && pattern.weekdays.length === 0) {
    return false;
  }
  if (
    isMonthlyOrYearly &&
    !pattern.byWeekday &&
    (!Number.isInteger(pattern.monthDay) ||
      pattern.monthDay < MIN_RECURRENCE_MONTH_DAY ||
      pattern.monthDay > MAX_RECURRENCE_MONTH_DAY)
  ) {
    return false;
  }
  if (
    isMonthlyOrYearly &&
    pattern.byWeekday &&
    pattern.weekIndex !== -1 &&
    (pattern.weekIndex < 1 || pattern.weekIndex > 4)
  ) {
    return false;
  }
  if (
    pattern.frequency === 'yearly' &&
    (!Number.isInteger(pattern.month) ||
      pattern.month < 1 ||
      pattern.month > 12)
  ) {
    return false;
  }
  if (
    pattern.endType === 'count' &&
    (!Number.isInteger(pattern.count) ||
      pattern.count < MIN_RECURRENCE_COUNT ||
      pattern.count > MAX_RECURRENCE_COUNT)
  ) {
    return false;
  }
  if (pattern.endType === 'until') {
    if (pattern.until === null) return false;
    if (
      pattern.until.year < MIN_RECURRENCE_YEAR ||
      pattern.until.year > MAX_RECURRENCE_YEAR
    ) {
      return false;
    }
    if (compareCalendarDays(pattern.until, start) < 0) return false;
  }

  switch (pattern.frequency) {
    case 'daily':
      return true;
    case 'weekly':
      return pattern.weekdays.includes(weekdayCodeForCalendarDay(start));
    case 'monthly':
      if (!pattern.byWeekday) {
        const maxDay = daysInMonth(start.year, start.month);
        const expected =
          pattern.monthDayOverflow === 'last-day'
            ? Math.min(pattern.monthDay, maxDay)
            : pattern.monthDay;
        return start.day === expected;
      }
      return (
        start.day ===
        earliestOrdinalWeekdayInMonth(
          start.year,
          start.month,
          pattern.weekdays,
          pattern.weekIndex
        )
      );
    case 'yearly':
      if (pattern.month !== start.month) return false;
      if (!pattern.byWeekday) {
        const maxDay = daysInMonth(start.year, start.month);
        const expected =
          pattern.monthDayOverflow === 'last-day'
            ? Math.min(pattern.monthDay, maxDay)
            : pattern.monthDay;
        return start.day === expected;
      }
      return (
        start.day ===
        earliestOrdinalWeekdayInMonth(
          start.year,
          start.month,
          pattern.weekdays,
          pattern.weekIndex
        )
      );
  }
}

export function recurrenceFrequencyLabel(
  frequency: CalendarRecurrenceFrequency,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (frequency) {
    case 'daily':
      return m.calendarRecurrenceDaily;
    case 'weekly':
      return m.calendarRecurrenceWeekly;
    case 'monthly':
      return m.calendarRecurrenceMonthly;
    case 'yearly':
      return m.calendarRecurrenceYearly;
  }
}

export function formatRecurrenceSummary(
  pattern: CalendarRecurrencePattern | null,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  if (!pattern) return m.calendarRecurrenceNone;
  const frequency = recurrenceFrequencyLabel(pattern.frequency, locale);
  return pattern.interval === 1
    ? frequency
    : formatMessage(
        m.calendarRecurrenceSummaryInterval,
        { frequency, interval: pattern.interval },
        locale
      );
}

export interface ExpandRecurrenceOptions {
  readonly maxOccurrences?: number;
  readonly rangeEnd?: CalendarDay | null;
  readonly firstDayOfWeek?: FirstDayOfWeek | FirstDayIndex;
  readonly onNonexistent?: 'skip' | NonexistentTimePolicy;
}

function buildOccurrence(
  day: CalendarDay,
  start: WallDateTime,
  timeZone: string,
  onNonexistent: 'skip' | NonexistentTimePolicy
): RecurrenceOccurrence | null {
  const requested: WallDateTime = {
    year: day.year,
    month: day.month,
    day: day.day,
    hour: start.hour,
    minute: start.minute,
    second: start.second,
    millisecond: start.millisecond,
  };

  try {
    const utcStartMs = resolveWallTimeToUtcMs(requested, timeZone, 'throw');
    return {
      dateKey: formatDateKey(day),
      wallStart: requested,
      utcStartMs,
      adjustedForDst: false,
    };
  } catch (error) {
    if (onNonexistent === 'skip') {
      return null;
    }
    if (onNonexistent === 'throw') {
      throw error;
    }
    const utcStartMs = resolveWallTimeToUtcMs(
      requested,
      timeZone,
      'next-valid'
    );
    const resolvedWall = getZonedWallDateTime(new Date(utcStartMs), timeZone);
    return {
      dateKey: formatDateKey(resolvedWall),
      wallStart: resolvedWall,
      utcStartMs,
      adjustedForDst: true,
    };
  }
}

/**
 * Pure recurrence occurrence generator built on the shared zoned date code.
 * Handles month-end overflow (`skip` vs `last-day`), leap years, configurable
 * week starts for multi-week intervals, and IANA DST transitions (skipping
 * nonexistent spring-forward wall times without consuming COUNT, matching the server).
 */
export function expandRecurrenceOccurrences(
  pattern: CalendarRecurrencePattern,
  start: WallDateTime,
  timeZone: string,
  options: ExpandRecurrenceOptions = {}
): readonly RecurrenceOccurrence[] {
  if (!isRecurrencePatternValidFor(pattern, start)) {
    return [];
  }

  const onNonexistent = options.onNonexistent ?? 'skip';
  const countCap =
    pattern.endType === 'count' ? pattern.count : Number.POSITIVE_INFINITY;
  const maxOccurrences = Math.min(
    countCap,
    Math.max(0, options.maxOccurrences ?? DEFAULT_MAX_OCCURRENCES)
  );
  if (maxOccurrences === 0) return [];

  const startDay: CalendarDay = {
    year: start.year,
    month: start.month,
    day: start.day,
  };
  const untilDay: CalendarDay | null =
    pattern.endType === 'until' && pattern.until !== null
      ? {
          year: pattern.until.year,
          month: pattern.until.month,
          day: pattern.until.day,
        }
      : null;

  const effectiveEnd: CalendarDay | null = (() => {
    if (untilDay && options.rangeEnd) {
      return compareCalendarDates(untilDay, options.rangeEnd) <= 0
        ? untilDay
        : options.rangeEnd;
    }
    return untilDay ?? options.rangeEnd ?? null;
  })();

  const isAfterEnd = (day: CalendarDay): boolean =>
    effectiveEnd !== null && compareCalendarDates(day, effectiveEnd) > 0;

  const results: RecurrenceOccurrence[] = [];

  if (pattern.frequency === 'daily') {
    for (
      let step = 0;
      step < MAX_SCAN_STEPS && results.length < maxOccurrences;
      step++
    ) {
      const day = addCalendarDays(startDay, step * pattern.interval);
      if (isAfterEnd(day)) break;
      const occ = buildOccurrence(day, start, timeZone, onNonexistent);
      if (occ !== null) results.push(occ);
    }
    return results;
  }

  if (pattern.frequency === 'weekly') {
    const selected = new Set(pattern.weekdays);
    const weekStartIso: FirstDayOfWeek = pattern.weekStartsOn
      ? weekdayCodeToIso(pattern.weekStartsOn)
      : options.firstDayOfWeek !== undefined
        ? normalizeFirstDayOfWeek(options.firstDayOfWeek)
        : 1;
    const anchorWeekStart = getWeekStartDay(startDay, weekStartIso);

    for (
      let weekStep = 0;
      weekStep < MAX_SCAN_STEPS && results.length < maxOccurrences;
      weekStep++
    ) {
      const weekStart = addCalendarDays(
        anchorWeekStart,
        weekStep * pattern.interval * 7
      );
      if (isAfterEnd(weekStart)) break;
      for (
        let offset = 0;
        offset < 7 && results.length < maxOccurrences;
        offset++
      ) {
        const day = addCalendarDays(weekStart, offset);
        if (compareCalendarDates(day, startDay) < 0) continue;
        if (isAfterEnd(day)) return results;
        if (selected.has(weekdayCodeForCalendarDay(day))) {
          const occ = buildOccurrence(day, start, timeZone, onNonexistent);
          if (occ !== null) results.push(occ);
        }
      }
    }
    return results;
  }

  if (pattern.frequency === 'monthly') {
    const startMonthTotal = start.year * 12 + (start.month - 1);
    for (
      let step = 0;
      step < MAX_SCAN_STEPS && results.length < maxOccurrences;
      step++
    ) {
      const totalMonths = startMonthTotal + step * pattern.interval;
      const year = Math.floor(totalMonths / 12);
      const month = (totalMonths % 12) + 1;
      const monthFirst: CalendarDay = { year, month, day: 1 };
      if (isAfterEnd(monthFirst)) break;

      let dayOfMonth: number | null;
      if (pattern.byWeekday) {
        dayOfMonth = earliestOrdinalWeekdayInMonth(
          year,
          month,
          pattern.weekdays,
          pattern.weekIndex
        );
      } else {
        const maxDay = daysInMonth(year, month);
        if (pattern.monthDay > maxDay) {
          dayOfMonth = pattern.monthDayOverflow === 'last-day' ? maxDay : null;
        } else {
          dayOfMonth = pattern.monthDay;
        }
      }

      if (dayOfMonth === null) continue;
      const day: CalendarDay = { year, month, day: dayOfMonth };
      if (compareCalendarDates(day, startDay) < 0) continue;
      if (isAfterEnd(day)) break;
      const occ = buildOccurrence(day, start, timeZone, onNonexistent);
      if (occ !== null) results.push(occ);
    }
    return results;
  }

  // Yearly
  for (
    let step = 0;
    step < MAX_SCAN_STEPS && results.length < maxOccurrences;
    step++
  ) {
    const year = start.year + step * pattern.interval;
    const month = pattern.month;
    const monthFirst: CalendarDay = { year, month, day: 1 };
    if (isAfterEnd(monthFirst)) break;

    let dayOfMonth: number | null;
    if (pattern.byWeekday) {
      dayOfMonth = earliestOrdinalWeekdayInMonth(
        year,
        month,
        pattern.weekdays,
        pattern.weekIndex
      );
    } else {
      const maxDay = daysInMonth(year, month);
      if (pattern.monthDay > maxDay) {
        dayOfMonth = pattern.monthDayOverflow === 'last-day' ? maxDay : null;
      } else {
        dayOfMonth = pattern.monthDay;
      }
    }

    if (dayOfMonth === null) continue;
    const day: CalendarDay = { year, month, day: dayOfMonth };
    if (compareCalendarDates(day, startDay) < 0) continue;
    if (isAfterEnd(day)) break;
    const occ = buildOccurrence(day, start, timeZone, onNonexistent);
    if (occ !== null) results.push(occ);
  }

  return results;
}
