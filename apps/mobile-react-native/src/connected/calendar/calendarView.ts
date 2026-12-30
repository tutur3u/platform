import type { CalendarFailure } from '../../data/calendar-api';
import type { CalendarViewMode } from '../../features/calendar/types';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../../l10n';
import {
  addDaysToCalendarDay,
  addMonthsToCalendarDay,
  type CalendarDay,
  type CalendarEvent,
  type CalendarSeriesOccurrence,
  type FirstDayOfWeek,
  getVisibleRangeForView,
  isCalendarOn,
  projectCalendarEvent,
  type ProjectedCalendarEvent,
} from '../../logic/calendar';
import type { CalendarState } from '../../state/calendar-controller';
import {
  itemsOf,
  type MonthRange,
  monthOf,
  statusOf,
} from '../../state/calendar-pages';
import type { ScreenStatus } from '../../ui';

/** Read on each side of the shown days, so that the next step is there already. */
const MARGIN_DAYS = 7;
const MONTH_MARGIN_DAYS = 35;
/** The agenda opens with this month and the next one. */
const AGENDA_MONTHS = 2;

/** The shown days, from `start` until before `end`. */
export function shownDays(
  mode: CalendarViewMode,
  day: CalendarDay,
  firstDay: FirstDayOfWeek,
  extraMonths: number
): { start: CalendarDay; end: CalendarDay } {
  if (mode !== 'agenda') return getVisibleRangeForView(day, mode, firstDay);
  const month = { ...day, day: 1 };
  return {
    start: day,
    end: addMonthsToCalendarDay(month, AGENDA_MONTHS + extraMonths),
  };
}

interface ShownDays {
  start: CalendarDay;
  end: CalendarDay;
}

export function monthsAround(
  { start, end }: ShownDays,
  mode: CalendarViewMode
): MonthRange {
  const margin = mode === 'month' ? MONTH_MARGIN_DAYS : MARGIN_DAYS;
  return [
    monthOf(addDaysToCalendarDay(start, -margin)),
    monthOf(addDaysToCalendarDay(end, margin)),
  ];
}

/** The months without which some of the shown days would look empty. */
export function neededMonths(
  { events }: CalendarState,
  mode: CalendarViewMode,
  day: CalendarDay,
  { start, end }: ShownDays
): MonthRange {
  const month = monthOf(day);
  if (mode === 'agenda') return [month, month];
  const all: MonthRange = [
    monthOf(start),
    monthOf(addDaysToCalendarDay(end, -1)),
  ];
  // The days around a month do not take it away when they cannot be read.
  return mode === 'month' && statusOf(events, all).failure
    ? [month, month]
    : all;
}

export function shownEvents(
  { events, series, sources }: CalendarState,
  months: MonthRange,
  timeZone: string
): {
  events: ProjectedCalendarEvent[];
  occurrences: ReadonlyMap<string, CalendarSeriesOccurrence>;
} {
  const isShown = (event: CalendarEvent) =>
    !sources || isCalendarOn(event, sources);
  const occurrences = itemsOf(series, months, ({ event }) => event.id).filter(
    ({ event }) => isShown(event)
  );
  return {
    events: [
      ...itemsOf(events, months, ({ id }) => id).filter(isShown),
      ...occurrences.map(({ event }) => event),
    ].map((event) => projectCalendarEvent(event, timeZone)),
    occurrences: new Map(occurrences.map((item) => [item.event.id, item])),
  };
}

const reasons: Record<CalendarFailure, MessageKey> = {
  signInAgain: 'connectedSessionEnded',
  forbidden: 'connectedForbidden',
  rateLimited: 'connectedTooMany',
  offline: 'connectedOffline',
  unavailable: 'connectedUnavailable',
  malformed: 'connectedUnreadable',
  gone: 'connectedUnavailable',
  tooLarge: 'connectedUnavailable',
  unconfirmed: 'connectedUnavailable',
  // Nobody sees it: the calendar that asked is closed.
  stopped: 'connectedUnavailable',
};

export const reasonOf = (failure: CalendarFailure): MessageKey =>
  reasons[failure];

export interface CalendarStatus {
  readonly status: ScreenStatus;
  readonly offline: boolean;
  readonly banner: string | null;
  readonly reason: string | undefined;
}

/**
 * `needed` are the months without which the view would look empty although
 * nobody knows that it is. `shown` are all months behind it. `hasRows` is false
 * for a view that would say that nothing is planned.
 */
export function calendarStatus(
  { events, series, sources, sourcesFailed, timeZone }: CalendarState,
  needed: MonthRange,
  shown: MonthRange,
  hasRows: boolean,
  locale: Locale
): CalendarStatus {
  const m = getMessages(locale);
  const single = statusOf(events, shown);
  const repeating = statusOf(series, shown);
  const failure = single.failure ?? repeating.failure;
  const result = {
    offline: failure === 'offline',
    banner: null,
    reason: failure ? m[reasons[failure]] : undefined,
  };
  if (single.failure === 'forbidden') {
    return { ...result, status: 'no-permission' };
  }
  // Neither the days nor the calendars to leave out are known yet.
  if (!timeZone || (!sources && !sourcesFailed)) {
    return { ...result, offline: false, status: 'loading' };
  }
  const singleNeeded = statusOf(events, needed);
  const repeatingNeeded = statusOf(series, needed);
  if (!singleNeeded.loaded) {
    return {
      ...result,
      status:
        singleNeeded.failure && !singleNeeded.loading ? 'error' : 'loading',
    };
  }
  // Single events alone look like the whole plan. Next to a failure they are
  // shown, because the banner says what is missing.
  if (!repeatingNeeded.loaded && !(repeatingNeeded.failure && hasRows)) {
    const failed = repeatingNeeded.failure && !repeatingNeeded.loading;
    return { ...result, status: failed ? 'error' : 'loading' };
  }
  return {
    ...result,
    status: 'ready',
    banner: bannerOf(),
  };

  function bannerOf(): string | null {
    // The offline banner says it already.
    if (failure === 'offline') return null;
    if (single.failure) {
      return formatMessage(m.calendarNotRefreshed, {
        reason: m[reasons[single.failure]],
      });
    }
    if (repeating.failure) return m.calendarRecurrenceLoadFailed;
    if (sourcesFailed) {
      return sources ? m.calendarChoiceOld : m.calendarAllShown;
    }
    return single.unread || repeating.unread ? m.calendarSomeUnread : null;
  }
}
