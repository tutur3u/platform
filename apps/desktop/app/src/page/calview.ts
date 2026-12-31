import {
  dayOf,
  daysBetween,
  type Language,
  longDate,
  monthOf,
  monthTitle,
  weekOf,
  weekTitle,
} from './dates.ts';
import type { Text } from './text.ts';

/** How much the calendar shows at once, in the order of the buttons. */
export const VIEWS = ['day', 'fourDays', 'week', 'month'] as const;
export type CalendarView = (typeof VIEWS)[number];

/** The days on the page. A month begins and ends with a whole week. */
export function rangeOf(
  view: CalendarView,
  day: Date
): { first: Date; days: number } {
  if (view === 'day') return { first: dayOf(day), days: 1 };
  if (view === 'fourDays') return { first: dayOf(day), days: 4 };
  if (view === 'week') return { first: weekOf(day), days: 7 };
  const first = weekOf(monthOf(day));
  const days = daysBetween(first, monthOf(day, 1));
  return { first, days: Math.ceil(days / 7) * 7 };
}

/** The same place in the period before or after. */
export function moved(view: CalendarView, day: Date, by: number): Date {
  if (view === 'month') return monthOf(day, by);
  if (view === 'fourDays') return dayOf(day, 4 * by);
  return dayOf(day, view === 'week' ? 7 * by : by);
}

/** The heading. A day has its year, as a week and a month have theirs. */
export function titleOf(
  view: CalendarView,
  day: Date,
  language: Language
): string {
  if (view === 'day') return longDate(day, language, monthOf(day, 12));
  if (view === 'fourDays') return weekTitle(day, language, 4);
  if (view === 'week') return weekTitle(weekOf(day), language);
  return monthTitle(day, language);
}

/** What the two arrows do. */
export function arrowsOf(view: CalendarView, t: Text): [string, string] {
  if (view === 'day') return [t.dayBefore, t.dayAfter];
  if (view === 'fourDays') return [t.fourBefore, t.fourAfter];
  if (view === 'week') return [t.weekBefore, t.weekAfter];
  return [t.monthBefore, t.monthAfter];
}
