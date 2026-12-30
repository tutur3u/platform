// Mirrors apps/mobile/lib/features/calendar/utils/calendar_date_time.dart, cubit/calendar_state.dart, and widgets/agenda_view.dart

import type { AgendaDayGroup, AgendaEventEntry } from './ranges';
import {
  isCalendarEventAllDay,
  type CalendarDay,
  type CalendarEvent,
  type ProjectedCalendarEvent,
  type WallDateTime,
} from './types';
import {
  addDaysToCalendarDay,
  compareCalendarDays,
  compareWallDateTimes,
  dayToWallStart,
  makeWallDateTime,
  wallDateTimeInZone,
} from './wall-time';

function isMidnight(wall: WallDateTime): boolean {
  return wall.hour === 0 && wall.minute === 0 && wall.second === 0;
}

export function projectCalendarEvent(
  event: CalendarEvent,
  timeZone: string
): ProjectedCalendarEvent {
  const start = event.startAt;
  const end = event.endAt;
  const baseAllDay = isCalendarEventAllDay(event);
  if (start === null) {
    return { event, wallStart: null, wallEnd: null, isAllDay: baseAllDay };
  }

  let wallStart = wallDateTimeInZone(start, timeZone);
  let wallEnd = end === null ? null : wallDateTimeInZone(end, timeZone);

  const legacyDateOnly =
    baseAllDay &&
    end !== null &&
    start.getUTCHours() === 0 &&
    start.getUTCMinutes() === 0 &&
    end.getUTCHours() === 0 &&
    end.getUTCMinutes() === 0;

  if (legacyDateOnly && end !== null) {
    wallStart = makeWallDateTime(
      start.getUTCFullYear(),
      start.getUTCMonth() + 1,
      start.getUTCDate()
    );
    wallEnd = makeWallDateTime(
      end.getUTCFullYear(),
      end.getUTCMonth() + 1,
      end.getUTCDate()
    );
  }

  const zonedMidnights =
    end !== null &&
    end.getTime() > start.getTime() &&
    wallEnd !== null &&
    isMidnight(wallStart) &&
    isMidnight(wallEnd);

  return {
    event,
    wallStart,
    wallEnd,
    isAllDay: baseAllDay || zonedMidnights,
  };
}

export function getAllDayBounds(
  projected: ProjectedCalendarEvent
): { readonly start: CalendarDay; readonly end: CalendarDay } | null {
  if (projected.wallStart === null) return null;
  const start: CalendarDay = {
    year: projected.wallStart.year,
    month: projected.wallStart.month,
    day: projected.wallStart.day,
  };
  if (projected.wallEnd === null) {
    return { start, end: addDaysToCalendarDay(start, 1) };
  }
  return {
    start,
    end: {
      year: projected.wallEnd.year,
      month: projected.wallEnd.month,
      day: projected.wallEnd.day,
    },
  };
}

function rangeOverlapsDay(
  start: WallDateTime,
  end: WallDateTime,
  day: CalendarDay
): boolean {
  const dayStart = dayToWallStart(day);
  const nextDayStart = dayToWallStart(addDaysToCalendarDay(day, 1));
  return (
    compareWallDateTimes(end, start) > 0 &&
    compareWallDateTimes(start, nextDayStart) < 0 &&
    compareWallDateTimes(end, dayStart) > 0
  );
}

export function calendarEventOverlapsDay(
  projected: ProjectedCalendarEvent,
  day: CalendarDay
): boolean {
  if (projected.isAllDay) {
    const bounds = getAllDayBounds(projected);
    if (bounds === null) return false;
    return rangeOverlapsDay(
      dayToWallStart(bounds.start),
      dayToWallStart(bounds.end),
      day
    );
  }

  const start = projected.wallStart;
  if (start === null) return false;
  const end = projected.wallEnd;
  // When clocks go back, an event can end at an earlier wall time.
  if (end === null || compareWallDateTimes(end, start) <= 0) {
    const dayStart = dayToWallStart(day);
    const nextDayStart = dayToWallStart(addDaysToCalendarDay(day, 1));
    return (
      compareWallDateTimes(start, dayStart) >= 0 &&
      compareWallDateTimes(start, nextDayStart) < 0
    );
  }
  return rangeOverlapsDay(start, end, day);
}

export function compareDayEvents(
  a: ProjectedCalendarEvent,
  b: ProjectedCalendarEvent
): number {
  if (a.isAllDay && !b.isAllDay) return -1;
  if (!a.isAllDay && b.isAllDay) return 1;
  const aStart = a.wallStart ?? makeWallDateTime(0);
  const bStart = b.wallStart ?? makeWallDateTime(0);
  return compareWallDateTimes(aStart, bStart);
}

export function getEventsForDay(
  projectedEvents: readonly ProjectedCalendarEvent[],
  day: CalendarDay
): ProjectedCalendarEvent[] {
  return projectedEvents
    .filter((item) => calendarEventOverlapsDay(item, day))
    .sort(compareDayEvents);
}

function dayKey(day: CalendarDay): string {
  return `${day.year}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}

export function buildAgendaDayGroups(
  projectedEvents: readonly ProjectedCalendarEvent[],
  selectedDay: CalendarDay,
  nowWall: WallDateTime
): AgendaDayGroup[] {
  const grouped = new Map<
    string,
    { day: CalendarDay; items: ProjectedCalendarEvent[] }
  >();

  for (const item of projectedEvents) {
    const start = item.wallStart;
    if (start === null) continue;
    const end = item.wallEnd ?? start;

    let day: CalendarDay = {
      year: start.year,
      month: start.month,
      day: start.day,
    };
    const rawEnd: CalendarDay = {
      year: end.year,
      month: end.month,
      day: end.day,
    };
    // Midnight belongs to the day before it, as in the day view.
    const endsBeforeDay =
      item.isAllDay ||
      (isMidnight(end) && compareWallDateTimes(end, start) > 0);
    const lastDay = endsBeforeDay ? addDaysToCalendarDay(rawEnd, -1) : rawEnd;

    while (compareCalendarDays(day, lastDay) <= 0) {
      if (compareCalendarDays(day, selectedDay) >= 0) {
        const key = dayKey(day);
        const existing = grouped.get(key);
        if (existing === undefined) {
          grouped.set(key, { day, items: [item] });
        } else {
          existing.items.push(item);
        }
      }
      day = addDaysToCalendarDay(day, 1);
    }
  }

  const sortedDays = [...grouped.values()].sort((a, b) =>
    compareCalendarDays(a.day, b.day)
  );
  const today: CalendarDay = {
    year: nowWall.year,
    month: nowWall.month,
    day: nowWall.day,
  };

  const result: AgendaDayGroup[] = [];
  let insertedNow = false;

  for (const group of sortedDays) {
    const sortedItems = [...group.items].sort(compareDayEvents);
    const isToday = compareCalendarDays(group.day, today) === 0;
    const entries: AgendaEventEntry[] = [];
    let nowIndicatorIndex: number | null = null;

    if (isToday) {
      const allDay = sortedItems.filter((item) => item.isAllDay);
      const timed = sortedItems.filter((item) => !item.isAllDay);
      for (const item of allDay) {
        entries.push({ projected: item, isPast: false });
      }
      for (const item of timed) {
        const effectiveEnd = item.wallEnd ?? item.wallStart;
        const isPast =
          effectiveEnd !== null &&
          compareWallDateTimes(effectiveEnd, nowWall) <= 0;
        if (nowIndicatorIndex === null && !isPast) {
          nowIndicatorIndex = entries.length;
        }
        entries.push({ projected: item, isPast });
      }
      if (nowIndicatorIndex === null) {
        nowIndicatorIndex = entries.length;
      }
      insertedNow = true;
    } else {
      for (const item of sortedItems) {
        const effectiveEnd = item.wallEnd ?? item.wallStart;
        const isPast =
          effectiveEnd !== null &&
          compareWallDateTimes(effectiveEnd, nowWall) <= 0;
        entries.push({ projected: item, isPast });
      }
    }

    result.push({
      day: group.day,
      entries,
      nowIndicatorIndex,
      nowIndicatorBeforeDay: false,
    });
  }

  // When today has no events, place a standalone Now indicator before the first future day.
  if (!insertedNow) {
    const firstFutureIdx = result.findIndex(
      (group) => compareCalendarDays(group.day, today) >= 0
    );
    const futureGroup =
      firstFutureIdx >= 0 ? result[firstFutureIdx] : undefined;
    if (futureGroup !== undefined) {
      result[firstFutureIdx] = {
        ...futureGroup,
        nowIndicatorBeforeDay: true,
      };
    }
  }

  return result;
}
