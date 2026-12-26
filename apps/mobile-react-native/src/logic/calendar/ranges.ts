// Mirrors apps/mobile/lib/features/calendar/utils/calendar_date_time.dart, calendar_event_draft.dart, cubit/calendar_cache_state.dart, widgets/month_view.dart, widgets/multi_day_schedule_view.dart, and features/settings/cubit/calendar_settings_state.dart

import {
  detectFirstDayOfWeekFromLocale,
  normalizeFirstDayOfWeek,
  parseFirstDayOfWeekPreference,
  resolveFirstDayOfWeek,
  resolveFirstDayOfWeekIndex,
} from '../shared/firstDayOfWeek';
import { isoWeekdayOfDate } from '../shared/zonedTime';
import type {
  CalendarDateRange,
  CalendarDay,
  CalendarViewMode,
  FirstDayIndex,
  FirstDayOfWeek,
  ProjectedCalendarEvent,
  WallDateTime,
} from './types';
import {
  addDaysToCalendarDay,
  addMonthsToCalendarDay,
  compareCalendarDays,
  compareWallDateTimes,
  makeWallDateTime,
} from './wall-time';

export {
  detectFirstDayOfWeekFromLocale,
  parseFirstDayOfWeekPreference,
  resolveFirstDayOfWeek,
  resolveFirstDayOfWeekIndex,
};

export interface AgendaEventEntry {
  readonly projected: ProjectedCalendarEvent;
  readonly isPast: boolean;
}

export interface AgendaDayGroup {
  readonly day: CalendarDay;
  readonly entries: readonly AgendaEventEntry[];
  readonly nowIndicatorIndex: number | null;
  /** True when today has no events and the standalone Now indicator precedes this day header. */
  readonly nowIndicatorBeforeDay: boolean;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

export function getWeekStartDay(
  day: CalendarDay,
  firstDayOfWeek: FirstDayOfWeek | FirstDayIndex
): CalendarDay {
  const isoFirstDay = normalizeFirstDayOfWeek(firstDayOfWeek);
  const weekday = isoWeekdayOfDate(day.year, day.month, day.day);
  const diff = (weekday - isoFirstDay + 7) % 7;
  return addDaysToCalendarDay(day, -diff);
}

export function getWeekDisplayMonth(
  weekStart: CalendarDay,
  selectedDay: CalendarDay
): CalendarDay {
  const weekEnd = addDaysToCalendarDay(weekStart, 7);
  const inWeek =
    compareCalendarDays(selectedDay, weekStart) >= 0 &&
    compareCalendarDays(selectedDay, weekEnd) < 0;
  const anchor = inWeek ? selectedDay : addDaysToCalendarDay(weekStart, 3);
  return { year: anchor.year, month: anchor.month, day: 1 };
}

export function getFetchRangeForView(
  anchor: CalendarDay,
  mode: CalendarViewMode
): CalendarDateRange {
  switch (mode) {
    case 'year':
      return {
        start: { year: anchor.year, month: 1, day: 1 },
        end: { year: anchor.year + 1, month: 1, day: 1 },
      };
    case 'day':
    case 'threeDays':
    case 'week':
    case 'month':
    case 'agenda':
      return {
        start: addMonthsToCalendarDay(
          { year: anchor.year, month: anchor.month, day: 1 },
          -1
        ),
        end: addMonthsToCalendarDay(
          { year: anchor.year, month: anchor.month, day: 1 },
          2
        ),
      };
    default:
      return assertNever(mode);
  }
}

export function getVisibleRangeForView(
  anchor: CalendarDay,
  mode: CalendarViewMode,
  firstDayOfWeek: FirstDayOfWeek | FirstDayIndex
): CalendarDateRange {
  switch (mode) {
    case 'day':
      return { start: anchor, end: addDaysToCalendarDay(anchor, 1) };
    case 'threeDays':
      return { start: anchor, end: addDaysToCalendarDay(anchor, 3) };
    case 'week': {
      const start = getWeekStartDay(anchor, firstDayOfWeek);
      return { start, end: addDaysToCalendarDay(start, 7) };
    }
    case 'month': {
      const firstOfMonth: CalendarDay = {
        year: anchor.year,
        month: anchor.month,
        day: 1,
      };
      const isoFirstDay = normalizeFirstDayOfWeek(firstDayOfWeek);
      const offset =
        (isoWeekdayOfDate(
          firstOfMonth.year,
          firstOfMonth.month,
          firstOfMonth.day
        ) -
          isoFirstDay +
          7) %
        7;
      const start = addDaysToCalendarDay(firstOfMonth, -offset);
      return { start, end: addDaysToCalendarDay(start, 42) };
    }
    case 'agenda':
      return getFetchRangeForView(anchor, 'agenda');
    case 'year':
      return getFetchRangeForView(anchor, 'year');
    default:
      return assertNever(mode);
  }
}

export function getNextAgendaForwardRange(
  currentRangeEnd: CalendarDay
): CalendarDateRange {
  return {
    start: currentRangeEnd,
    end: addMonthsToCalendarDay(
      { year: currentRangeEnd.year, month: currentRangeEnd.month, day: 1 },
      2
    ),
  };
}

export function getCalendarToolbarStart(
  viewedDay: CalendarDay,
  nowWall: WallDateTime
): WallDateTime {
  const nextHalfHour =
    Math.floor((nowWall.hour * 60 + nowWall.minute) / 30) * 30 + 30;
  const clamped = Math.max(0, Math.min(23 * 60 + 30, nextHalfHour));
  return makeWallDateTime(
    viewedDay.year,
    viewedDay.month,
    viewedDay.day,
    0,
    clamped
  );
}

export function getCalendarDraftEnd(
  start: WallDateTime,
  end: WallDateTime,
  allDay: boolean
): WallDateTime {
  if (allDay) {
    const first = makeWallDateTime(start.year, start.month, start.day);
    const last = makeWallDateTime(end.year, end.month, end.day);
    return compareWallDateTimes(last, first) < 0 ? first : last;
  }
  if (compareWallDateTimes(end, start) > 0) return end;
  return makeWallDateTime(
    start.year,
    start.month,
    start.day,
    start.hour + 1,
    start.minute,
    start.second,
    start.millisecond
  );
}
