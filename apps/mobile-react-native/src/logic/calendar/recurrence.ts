// Mirrors apps/mobile/lib/data/models/calendar_recurrence.dart and features/calendar/utils/calendar_recurrence_draft.dart

import { daysInMonth, isoWeekdayOfDate } from '../shared/zonedTime';
import { compareCalendarDays, makeWallDateTime } from './wall-time';
import {
  CALENDAR_RECURRENCE_WEEKDAYS,
  type CalendarDay,
  type CalendarRecurrenceEndType,
  type CalendarRecurrenceFrequency,
  type CalendarRecurrenceRule,
  type CalendarRecurrenceWeekday,
  type MonthDayOverflow,
  type WallDateTime,
} from './types';

export interface RecurrencePattern {
  readonly frequency: CalendarRecurrenceFrequency;
  readonly interval: number;
  readonly weekdays: readonly CalendarRecurrenceWeekday[];
  readonly byWeekday: boolean;
  readonly monthDay: number;
  readonly weekIndex: number;
  readonly month: number;
  readonly weekStartsOn: string | null;
  readonly monthDayOverflow: MonthDayOverflow;
  readonly endType: CalendarRecurrenceEndType;
  readonly count: number;
  readonly until: WallDateTime | null;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function pad2(value: number): string {
  return String(Math.trunc(value)).padStart(2, '0');
}

function pad4(value: number): string {
  return String(Math.trunc(value)).padStart(4, '0');
}

function weekdayCodeFor(day: CalendarDay): CalendarRecurrenceWeekday {
  const code =
    CALENDAR_RECURRENCE_WEEKDAYS[
      isoWeekdayOfDate(day.year, day.month, day.day) - 1
    ];
  return code ?? 'MO';
}

function weekIndexOf(day: CalendarDay): number {
  const idx = Math.ceil(day.day / 7);
  return idx > 4 ? -1 : idx;
}

export function formatRecurrenceLocalString(wall: WallDateTime): string {
  return `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)}T${pad2(wall.hour)}:${pad2(wall.minute)}:${pad2(wall.second)}`;
}

export function parseRecurrenceLocalWall(local: string): WallDateTime {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      local.trim()
    );
  if (match === null) {
    throw new Error(`Invalid local recurrence timestamp: ${local}`);
  }
  const year = Number.parseInt(match[1] ?? '0', 10);
  const month = Number.parseInt(match[2] ?? '1', 10);
  const day = Number.parseInt(match[3] ?? '1', 10);
  const hour = Number.parseInt(match[4] ?? '0', 10);
  const minute = Number.parseInt(match[5] ?? '0', 10);
  const second = Number.parseInt(match[6] ?? '0', 10);
  return makeWallDateTime(year, month, day, hour, minute, second);
}

export function createInitialRecurrencePattern(
  start: WallDateTime
): RecurrencePattern {
  return {
    frequency: 'weekly',
    interval: 1,
    weekdays: [weekdayCodeFor(start)],
    byWeekday: false,
    monthDay: start.day,
    weekIndex: weekIndexOf(start),
    month: start.month,
    weekStartsOn: null,
    monthDayOverflow: 'skip',
    endType: 'never',
    count: 10,
    until: null,
  };
}

export function recurrencePatternFromRule(
  rule: CalendarRecurrenceRule,
  start: WallDateTime
): RecurrencePattern {
  return {
    frequency: rule.frequency,
    interval: rule.interval,
    weekdays: rule.weekdays ?? [weekdayCodeFor(start)],
    byWeekday: rule.weekIndex !== null,
    monthDay: rule.monthDay ?? start.day,
    weekIndex: rule.weekIndex ?? weekIndexOf(start),
    month: rule.month ?? start.month,
    weekStartsOn: rule.weekStartsOn,
    monthDayOverflow: rule.monthDayOverflow ?? 'skip',
    endType: rule.endType,
    count: rule.count ?? 10,
    until: rule.until === null ? null : parseRecurrenceLocalWall(rule.until),
  };
}

export function recurrencePatternUsesWeekdays(
  pattern: RecurrencePattern
): boolean {
  return (
    pattern.frequency === 'weekly' ||
    ((pattern.frequency === 'monthly' || pattern.frequency === 'yearly') &&
      pattern.byWeekday)
  );
}

export function followRecurrenceStart(
  pattern: RecurrencePattern,
  previous: WallDateTime,
  next: WallDateTime
): RecurrencePattern {
  const previousDay = weekdayCodeFor(previous);
  return {
    ...pattern,
    weekdays:
      pattern.weekdays.length === 1 && pattern.weekdays[0] === previousDay
        ? [weekdayCodeFor(next)]
        : pattern.weekdays,
    monthDay: pattern.monthDay === previous.day ? next.day : pattern.monthDay,
    weekIndex:
      pattern.weekIndex === weekIndexOf(previous)
        ? weekIndexOf(next)
        : pattern.weekIndex,
    month: pattern.month === previous.month ? next.month : pattern.month,
  };
}

export function buildRecurrenceRuleFromPattern(
  pattern: RecurrencePattern,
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
        ? formatRecurrenceLocalString(pattern.until).slice(0, 10)
        : null,
  };
}

function earliestOrdinalDay(
  date: CalendarDay,
  weekdays: readonly CalendarRecurrenceWeekday[],
  weekIndex: number
): number {
  const firstWeekday = isoWeekdayOfDate(date.year, date.month, 1);
  const last = daysInMonth(date.year, date.month);
  const lastWeekday = isoWeekdayOfDate(date.year, date.month, last);
  let earliest = 99;
  for (const code of weekdays) {
    const index = CALENDAR_RECURRENCE_WEEKDAYS.indexOf(code) + 1;
    const candidate =
      weekIndex === -1
        ? last - ((lastWeekday - index + 7) % 7)
        : 1 + ((index - firstWeekday + 7) % 7) + (weekIndex - 1) * 7;
    if (candidate < earliest) earliest = candidate;
  }
  return earliest;
}

export function isRecurrencePatternValidFor(
  pattern: RecurrencePattern,
  start: WallDateTime
): boolean {
  const isMonthlyOrYearly =
    pattern.frequency === 'monthly' || pattern.frequency === 'yearly';
  if (
    !Number.isInteger(pattern.interval) ||
    pattern.interval < 1 ||
    pattern.interval > 1000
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
      pattern.monthDay < 1 ||
      pattern.monthDay > 31)
  ) {
    return false;
  }
  if (
    pattern.endType === 'count' &&
    (!Number.isInteger(pattern.count) ||
      pattern.count < 1 ||
      pattern.count > 10_000)
  ) {
    return false;
  }
  if (pattern.endType === 'until') {
    if (pattern.until === null) return false;
    if (compareCalendarDays(pattern.until, start) < 0) return false;
  }

  switch (pattern.frequency) {
    case 'daily':
      return true;
    case 'weekly':
      return pattern.weekdays.includes(weekdayCodeFor(start));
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
        earliestOrdinalDay(start, pattern.weekdays, pattern.weekIndex)
      );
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
        earliestOrdinalDay(start, pattern.weekdays, pattern.weekIndex)
      );
    default:
      return assertNever(pattern.frequency);
  }
}
