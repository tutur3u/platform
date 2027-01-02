import { getMessages, type Locale } from '../../l10n';
import type { CalendarState } from '../../state/calendar-controller';
import type { MonthRange } from '../../state/calendar-pages';
import { calendarStatus } from '../calendar/calendarView';
import { withLastLoaded } from '../lastLoaded';
import type { HomeCardState } from './HomeCard';

/** Whether the events of these months are there, and what to say if not. */
export function calendarRead(
  state: CalendarState,
  months: MonthRange,
  hasRows: boolean,
  locale: Locale
): Pick<HomeCardState, 'status' | 'problem'> {
  const { status, banner, offline, reason } = calendarStatus(
    state,
    months,
    months,
    hasRows,
    locale
  );
  if (status === 'loading') return { status, problem: null };
  if (status !== 'ready') {
    return {
      status: 'problem',
      problem: reason ?? getMessages(locale).connectedUnavailable,
    };
  }
  const problem = offline ? reason : banner;
  if (!problem) return { status, problem: null };
  const [first, last] = months;
  const pages = Array.from({ length: last - first + 1 }, (_, index) => [
    state.events.get(first + index),
    state.series.get(first + index),
  ]).flat();
  const times = pages.flatMap((page) => page?.loadedAt ?? []);
  const hasFailed = pages.some((page) => page?.failure);
  const loadedAt = hasFailed && times.length > 0 ? Math.min(...times) : null;
  return { status, problem: withLastLoaded(problem, loadedAt, locale) };
}
