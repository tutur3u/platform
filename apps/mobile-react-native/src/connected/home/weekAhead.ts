import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  addDaysToCalendarDay,
  type CalendarDay,
  dayToWallStart,
  getEventsForDay,
  wallToEpochPseudoMs,
} from '../../logic/calendar';
import type { CalendarState } from '../../state/calendar-controller';
import { type MonthRange, monthOf } from '../../state/calendar-pages';
import { shownEvents } from '../calendar/calendarView';
import { calendarRead } from './calendarRead';
import type { DayBarsState } from './DayBars';
import type { HomeCardState } from './HomeCard';

const DAYS = 7;

/** `days` is empty when nothing is planned. */
export type WeekAheadState = HomeCardState & DayBarsState;

/** The months of today and the six days after it. */
export const weekAheadMonths = (today: CalendarDay): MonthRange => [
  monthOf(today),
  monthOf(addDaysToCalendarDay(today, DAYS - 1)),
];

/** How many events each of the next days has, without naming any. */
export function weekAheadCard(
  state: CalendarState,
  today: CalendarDay,
  timeZone: string,
  locale: Locale
): WeekAheadState {
  const m = getMessages(locale);
  const months = weekAheadMonths(today);
  const { events } = shownEvents(state, months, timeZone);
  const name = (style: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...style, timeZone: 'UTC' });
  const short = name({ weekday: 'short' });
  const full = name({ weekday: 'long', day: 'numeric', month: 'long' });
  const countText = (count: number) =>
    formatMessage(m.homeEventCount, { count }, locale);

  // An event over several days is one event, and a part of each of its days.
  const ids = new Set<string>();
  const days = Array.from({ length: DAYS }, (_, ahead) => {
    const day = addDaysToCalendarDay(today, ahead);
    const at = wallToEpochPseudoMs(dayToWallStart(day));
    const onDay = getEventsForDay(events, day);
    for (const { event } of onDay) ids.add(event.id);
    return {
      key: String(at),
      weekday: short.format(at),
      count: onDay.length,
      said: `${full.format(at)}: ${countText(onDay.length)}`,
    };
  });
  const read = calendarRead(state, months, ids.size > 0, locale);
  const isReady = read.status === 'ready';
  const isPlanned = ids.size > 0;
  // Nobody knows that a week is empty when a part of it could not be read.
  const isUnknown = isReady && !isPlanned && read.problem !== null;
  return {
    status: isUnknown ? 'problem' : read.status,
    problem: read.problem,
    rows: [],
    days: isReady && isPlanned ? days : [],
    total: isReady ? countText(ids.size) : '',
  };
}
