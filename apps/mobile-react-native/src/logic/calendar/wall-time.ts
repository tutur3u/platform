// Mirrors apps/mobile/lib/features/calendar/utils/calendar_date_time.dart

import {
  addCalendarDays,
  addCalendarMonths,
  compareCalendarDates,
  getZonedWallDateTime,
  resolveWallTimeToUtcMs,
} from '../shared/zonedTime';
import type { CalendarDay, WallDateTime } from './types';

function pad2(value: number): string {
  return String(Math.trunc(value)).padStart(2, '0');
}

function pad4(value: number): string {
  return String(Math.trunc(value)).padStart(4, '0');
}

export function makeWallDateTime(
  year: number,
  month = 1,
  day = 1,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0
): WallDateTime {
  const normalized = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond)
  );
  return {
    year: normalized.getUTCFullYear(),
    month: normalized.getUTCMonth() + 1,
    day: normalized.getUTCDate(),
    hour: normalized.getUTCHours(),
    minute: normalized.getUTCMinutes(),
    second: normalized.getUTCSeconds(),
    millisecond: normalized.getUTCMilliseconds(),
  };
}

export function wallToEpochPseudoMs(wall: WallDateTime): number {
  return Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
    wall.millisecond
  );
}

export function dayToWallStart(day: CalendarDay): WallDateTime {
  return makeWallDateTime(day.year, day.month, day.day);
}

export function addDaysToCalendarDay(
  day: CalendarDay,
  delta: number
): CalendarDay {
  return addCalendarDays(day, delta);
}

export function addMonthsToCalendarDay(
  day: CalendarDay,
  months: number
): CalendarDay {
  return addCalendarMonths(day, months);
}

export function compareWallDateTimes(a: WallDateTime, b: WallDateTime): number {
  const diff = wallToEpochPseudoMs(a) - wallToEpochPseudoMs(b);
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

export function compareCalendarDays(a: CalendarDay, b: CalendarDay): number {
  return compareCalendarDates(a, b);
}

// Returns 0 for Sunday through 6 for Saturday.
export function getSundayBasedWeekday(day: CalendarDay): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

export function wallDateTimeInZone(
  instant: Date,
  timeZone: string
): WallDateTime {
  return getZonedWallDateTime(instant, timeZone);
}

// Selects the first instant on DST fall-back and throws on nonexistent spring-forward times.
export function wallDateTimeToUtc(wall: WallDateTime, timeZone: string): Date {
  return new Date(resolveWallTimeToUtcMs(wall, timeZone, 'throw'));
}

export function formatWallIso8601WithOffset(
  wall: WallDateTime,
  timeZone: string
): string {
  const local = `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)}T${pad2(wall.hour)}:${pad2(wall.minute)}:${pad2(wall.second)}`;
  let instant: Date;
  try {
    instant = wallDateTimeToUtc({ ...wall, millisecond: 0 }, timeZone);
  } catch {
    return local;
  }
  const wallWithoutMs = wallToEpochPseudoMs({ ...wall, millisecond: 0 });
  const offsetMinutes = Math.round(
    (wallWithoutMs - instant.getTime()) / 60_000
  );
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absMinutes = Math.abs(offsetMinutes);
  return `${local}${sign}${pad2(Math.floor(absMinutes / 60))}:${pad2(absMinutes % 60)}`;
}
