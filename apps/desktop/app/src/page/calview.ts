import type { LocalChoices } from '../shared/choices/calls.ts';
import {
  dayOf,
  daysBetween,
  type FirstDay,
  type Language,
  longDate,
  monthOf,
  monthTitle,
  weekOf,
  weekTitle,
} from './dates.ts';
import type { Text } from './text.ts';

/** How much the calendar shows at once. */
export type CalendarView = LocalChoices['calendar.view'];
/** In the order of their buttons. */
export const VIEWS: readonly CalendarView[] = ['day', 'week', 'month'];

/** The days on the page. A month begins and ends with a whole week. */
export function rangeOf(
  view: CalendarView,
  day: Date,
  begins: FirstDay
): { first: Date; days: number } {
  if (view === 'day') return { first: dayOf(day), days: 1 };
  if (view === 'week') return { first: weekOf(day, begins), days: 7 };
  const first = weekOf(monthOf(day), begins);
  const days = daysBetween(first, monthOf(day, 1));
  return { first, days: Math.ceil(days / 7) * 7 };
}

/** The same place in the day, week or month before or after. */
export function moved(view: CalendarView, day: Date, by: number): Date {
  if (view === 'month') return monthOf(day, by);
  return dayOf(day, view === 'week' ? 7 * by : by);
}

/** "Wednesday 30 December 2026", always with the year, like the other two. */
export function titleOf(
  view: CalendarView,
  day: Date,
  begins: FirstDay,
  language: Language
): string {
  if (view === 'day') return longDate(day, language, monthOf(day, 12));
  if (view === 'week') return weekTitle(weekOf(day, begins), language);
  return monthTitle(day, language);
}

/** What the two arrows do. */
export const arrowsOf = (view: CalendarView, t: Text): [string, string] =>
  view === 'day'
    ? [t.dayBefore, t.dayAfter]
    : view === 'week'
      ? [t.weekBefore, t.weekAfter]
      : [t.monthBefore, t.monthAfter];
