import {
  formatRecurrenceSummary,
  recurrencePatternFromRule,
} from '../../features/calendar/recurrencePattern';
import { createStandardDayHours } from '../../features/calendar/timelineAxis';
import type {
  CalendarAgendaDay,
  CalendarAllDayEntry,
  CalendarDayColumn,
  CalendarEventItem,
  CalendarMonthDay,
  CalendarTimedEvent,
} from '../../features/calendar/types';
import type { CalendarCopies } from '../../data/calendar-api';
import type { CalendarSearchItem } from '../../features/calendar/partsTypes';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  addDaysToCalendarDay,
  buildAgendaDayGroups,
  calendarDescriptionText,
  calendarEventOverlapsDay,
  type CalendarDay,
  type CalendarEvent,
  type CalendarRecurrenceRule,
  compareCalendarDays,
  compareWallDateTimes,
  dayToWallStart,
  type FirstDayOfWeek,
  getAllDayBounds,
  getCalendarEventPlace,
  getCalendarEventTone,
  getEventsForDay,
  getVisibleRangeForView,
  parseRecurrenceLocalWall,
  type ProjectedCalendarEvent,
  type WallDateTime,
  wallDateTimeInZone,
  wallToEpochPseudoMs,
} from '../../logic/calendar';
import { formatDateKey } from '../../logic/shared/zonedTime';
import type { MonthRange } from '../../state/calendar-pages';

type DateStyle =
  | 'time'
  | 'date'
  | 'full'
  | 'weekday'
  | 'month'
  | 'shortMonth'
  | 'day';

const styles: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  weekday: { weekday: 'short' },
  month: { month: 'long', year: 'numeric' },
  shortMonth: { month: 'short', year: 'numeric' },
  day: { weekday: 'long' },
};
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Wall times are already in the person's zone, so they are written as they are. */
function write(wall: WallDateTime, style: DateStyle, locale: Locale): string {
  const key = `${locale}:${style}`;
  const formatter =
    formatters.get(key) ??
    new Intl.DateTimeFormat(locale, { ...styles[style], timeZone: 'UTC' });
  formatters.set(key, formatter);
  return formatter.format(wallToEpochPseudoMs(wall));
}

const writeDay = (day: CalendarDay, style: DateStyle, locale: Locale) =>
  write(dayToWallStart(day), style, locale);

export const monthHeading = (day: CalendarDay, locale: Locale) =>
  writeDay(day, 'month', locale);
export const dayHeading = (day: CalendarDay, locale: Locale) =>
  writeDay(day, 'full', locale);
export const timeLabel = (wall: WallDateTime, locale: Locale) =>
  write(wall, 'time', locale);

export const dateTimeLabel = (wall: WallDateTime, locale: Locale) =>
  `${write(wall, 'date', locale)}, ${timeLabel(wall, locale)}`;

/** Says when connected calendars were copied, and whether some may be older. */
export function copiesText(
  copies: CalendarCopies | null,
  timeZone: string,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (!copies?.updatedAt) return m.calendarLastSyncUnknown;
  const wall = wallDateTimeInZone(copies.updatedAt, timeZone);
  const time = dateTimeLabel(wall, locale);
  return formatMessage(
    copies.behind ? m.calendarSomeOutdated : m.calendarLastSync,
    { time },
    locale
  );
}

const isSameDay = (a: CalendarDay, b: CalendarDay) =>
  compareCalendarDays(a, b) === 0;

function span(first: string, last: string): string {
  return first === last ? first : `${first} – ${last}`;
}

function datesOf(event: ProjectedCalendarEvent, locale: Locale): string {
  if (!event.wallStart) return '';
  if (!event.isAllDay) {
    return span(
      writeDay(event.wallStart, 'date', locale),
      writeDay(event.wallEnd ?? event.wallStart, 'date', locale)
    );
  }
  const bounds = getAllDayBounds(event);
  if (!bounds) return '';
  return span(
    writeDay(bounds.start, 'date', locale),
    writeDay(addDaysToCalendarDay(bounds.end, -1), 'date', locale)
  );
}

function timesOf(event: ProjectedCalendarEvent, locale: Locale): string {
  const { wallStart, wallEnd } = event;
  if (!wallStart || event.isAllDay) return '';
  const start = timeLabel(wallStart, locale);
  if (!wallEnd) return start;
  const end = timeLabel(wallEnd, locale);
  if (isSameDay(wallStart, wallEnd)) return span(start, end);
  return `${writeDay(wallStart, 'date', locale)}, ${start} – ${writeDay(wallEnd, 'date', locale)}, ${end}`;
}

/** What people call the service behind a connected calendar. */
export function providerLabel(provider: string, locale: Locale): string {
  const m = getMessages(locale);
  switch (provider) {
    case 'google':
      return m.calendarSourceGoogle;
    case 'microsoft':
      return m.calendarSourceOutlook;
    default:
      return m.calendarSourceOther;
  }
}

/** An event of a list. Its description is left to `toOpenedItem`. */
export function toEventItem(
  projected: ProjectedCalendarEvent,
  now: WallDateTime,
  locale: Locale
): CalendarEventItem {
  const m = getMessages(locale);
  const { event } = projected;
  const end = projected.wallEnd ?? projected.wallStart;
  return {
    id: event.id,
    title: event.textUnreadable
      ? m.calendarEncryptedEvent
      : event.title?.trim() || m.calendarUntitledEvent,
    dateLabel: datesOf(projected, locale),
    timeRangeLabel: timesOf(projected, locale),
    isAllDay: projected.isAllDay,
    isPast: end !== null && compareWallDateTimes(end, now) <= 0,
    tone: getCalendarEventTone(event),
    location: getCalendarEventPlace(event),
    sourceLabel: event.connectedTo
      ? providerLabel(event.connectedTo, locale)
      : null,
    notice: event.textUnreadable ? m.calendarEncryptedNotice : null,
  };
}

export function toOpenedItem(
  projected: ProjectedCalendarEvent,
  now: WallDateTime,
  locale: Locale
): CalendarEventItem {
  const { description } = projected.event;
  return {
    ...toEventItem(projected, now, locale),
    description: description ? calendarDescriptionText(description) : null,
  };
}

export function recurrenceText(
  rule: CalendarRecurrenceRule,
  originalStart: string,
  locale: Locale
): string {
  const start = parseRecurrenceLocalWall(originalStart);
  // The summary does not say when the series ends.
  const pattern = recurrencePatternFromRule({ ...rule, until: null }, start);
  return formatRecurrenceSummary(pattern, locale);
}

/** Cuts an event to the shown days, so that a very long one stays cheap. */
function cut(
  event: ProjectedCalendarEvent,
  first: WallDateTime,
  end: WallDateTime
): ProjectedCalendarEvent | null {
  const { wallStart } = event;
  if (!wallStart) return null;
  const wallEnd = event.wallEnd ?? wallStart;
  const startsBefore = compareWallDateTimes(wallStart, first) < 0;
  if (
    compareWallDateTimes(wallStart, end) >= 0 ||
    // Midnight belongs to the day before it.
    (startsBefore && compareWallDateTimes(wallEnd, first) <= 0)
  ) {
    return null;
  }
  return {
    ...event,
    wallStart: startsBefore ? first : wallStart,
    wallEnd: compareWallDateTimes(wallEnd, end) > 0 ? end : wallEnd,
  };
}

/** The days from `first` until before `end` that have events. */
export function toAgendaDays(
  events: readonly ProjectedCalendarEvent[],
  first: CalendarDay,
  end: CalendarDay,
  now: WallDateTime,
  locale: Locale
): CalendarAgendaDay[] {
  const m = getMessages(locale);
  const items = new Map(
    events.map((event) => [event.event.id, toEventItem(event, now, locale)])
  );
  const shown = events.flatMap(
    (event) => cut(event, dayToWallStart(first), dayToWallStart(end)) ?? []
  );
  return buildAgendaDayGroups(shown, first, now)
    .filter(({ day }) => compareCalendarDays(day, end) < 0)
    .map(({ day, entries }) => {
      const isToday = isSameDay(day, now);
      return {
        dateKey: formatDateKey(day),
        dayNumber: String(day.day),
        label: isToday ? m.calendarToday : writeDay(day, 'day', locale),
        dateSubtitle: writeDay(day, 'date', locale),
        isToday,
        events: entries.flatMap(
          ({ projected }) => items.get(projected.event.id) ?? []
        ),
      };
    });
}

const MINUTE_MS = 60_000;

export function toDayEvents(
  events: readonly ProjectedCalendarEvent[],
  day: CalendarDay,
  now: WallDateTime,
  locale: Locale
): { allDay: CalendarEventItem[]; timed: CalendarTimedEvent[] } {
  const midnight = wallToEpochPseudoMs(dayToWallStart(day));
  const minutes = (wall: WallDateTime) =>
    (wallToEpochPseudoMs(wall) - midnight) / MINUTE_MS;
  const allDay: CalendarEventItem[] = [];
  const timed: CalendarTimedEvent[] = [];
  for (const projected of getEventsForDay(events, day)) {
    const item = toEventItem(projected, now, locale);
    if (projected.isAllDay || !projected.wallStart) {
      allDay.push(item);
      continue;
    }
    const startMinutes = minutes(projected.wallStart);
    timed.push({
      ...item,
      isAllDay: false,
      startMinutes,
      endMinutes: Math.max(
        startMinutes,
        minutes(projected.wallEnd ?? projected.wallStart)
      ),
    });
  }
  return { allDay, timed };
}

/** The columns of a week or of three days, and the bars above them. */
export function toDayColumns(
  events: readonly ProjectedCalendarEvent[],
  { start, end }: { start: CalendarDay; end: CalendarDay },
  selected: CalendarDay,
  now: WallDateTime,
  locale: Locale
): { days: CalendarDayColumn[]; allDay: CalendarAllDayEntry[] } {
  const shown: CalendarDay[] = [];
  for (
    let day = start;
    compareCalendarDays(day, end) < 0;
    day = addDaysToCalendarDay(day, 1)
  ) {
    shown.push(day);
  }
  const hours = createStandardDayHours();
  const allDay = events
    .filter(({ isAllDay }) => isAllDay)
    .flatMap((event) => {
      const isIn = (day: CalendarDay) => calendarEventOverlapsDay(event, day);
      const startDayIndex = shown.findIndex(isIn);
      if (startDayIndex < 0) return [];
      return {
        event: toEventItem(event, now, locale),
        startDayIndex,
        endDayIndex: shown.findLastIndex(isIn),
        continuesBefore: isIn(addDaysToCalendarDay(start, -1)),
        continuesAfter: isIn(end),
      };
    });
  return {
    allDay,
    days: shown.map((day) => {
      const isToday = isSameDay(day, now);
      return {
        dateKey: formatDateKey(day),
        weekdayLabel: writeDay(day, 'weekday', locale),
        dayNumber: String(day.day),
        fullDateLabel: dayHeading(day, locale),
        isToday,
        isSelected: isSameDay(day, selected),
        hours,
        currentMinutes: isToday ? minutesOfDay(now) : null,
        timedEvents: toDayEvents(events, day, now, locale).timed,
      };
    }),
  };
}

/** The first and last of the shown days, in words. */
export const rangeHeading = (
  { start, end }: { start: CalendarDay; end: CalendarDay },
  locale: Locale
) =>
  span(
    writeDay(start, 'date', locale),
    writeDay(addDaysToCalendarDay(end, -1), 'date', locale)
  );

const readable = new WeakMap<CalendarEvent, string>();

/** The description as an opened event shows it, worked out once per event. */
function readableText(event: CalendarEvent): string | null {
  if (!event.description) return null;
  const known = readable.get(event);
  if (known !== undefined) return known;
  const text = calendarDescriptionText(event.description);
  readable.set(event, text);
  return text;
}

export const toSearchItems = (
  events: readonly ProjectedCalendarEvent[],
  now: WallDateTime,
  locale: Locale
): CalendarSearchItem[] =>
  events.flatMap((projected) => {
    if (!projected.wallStart) return [];
    const event = toEventItem(projected, now, locale);
    return {
      event: { ...event, description: readableText(projected.event) },
      dateText: event.dateLabel,
      timeText: event.timeRangeLabel,
      sortKey: wallToEpochPseudoMs(projected.wallStart),
    };
  });

/** Ranges of months in words, such as "Dec 2026 – Feb 2027". */
export const monthsText = (
  ranges: readonly MonthRange[],
  locale: Locale
): string =>
  ranges
    .map((range) => {
      const [first, last] = range.map((month) =>
        writeDay(
          { year: Math.floor(month / 12), month: (month % 12) + 1, day: 1 },
          'shortMonth',
          locale
        )
      );
      return span(first ?? '', last ?? '');
    })
    .join(', ');

export function minutesOfDay(wall: WallDateTime): number {
  return wall.hour * 60 + wall.minute;
}

export function toMonthDays(
  events: readonly ProjectedCalendarEvent[],
  month: CalendarDay,
  selected: CalendarDay,
  firstDay: FirstDayOfWeek,
  now: WallDateTime,
  locale: Locale
): { weekdays: string[]; days: CalendarMonthDay[] } {
  const { start } = getVisibleRangeForView(month, 'month', firstDay);
  const items = new Map(
    events.map((event) => [event.event.id, toEventItem(event, now, locale)])
  );
  const days = Array.from({ length: 42 }, (_, index) =>
    addDaysToCalendarDay(start, index)
  );
  return {
    weekdays: days.slice(0, 7).map((day) => writeDay(day, 'weekday', locale)),
    days: days.map((day) => ({
      dateKey: formatDateKey(day),
      dayNumber: String(day.day),
      fullDateLabel: dayHeading(day, locale),
      isInFocusedMonth: day.month === month.month && day.year === month.year,
      isToday: isSameDay(day, now),
      isSelected: isSameDay(day, selected),
      events: getEventsForDay(events, day).flatMap(
        ({ event }) => items.get(event.id) ?? []
      ),
    })),
  };
}
