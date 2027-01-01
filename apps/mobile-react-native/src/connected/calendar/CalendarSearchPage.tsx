import React, { useMemo } from 'react';
import { CalendarSearchResultsView } from '../../features/calendar/CalendarSearchResultsView';
import type { CalendarEventItem } from '../../features/calendar/types';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  ProjectedCalendarEvent,
  WallDateTime,
} from '../../logic/calendar';
import type { CalendarState } from '../../state/calendar-controller';
import { loadedMonths } from '../../state/calendar-pages';
import { monthsText, toSearchItems } from './calendarItems';
import type { CalendarStatus } from './calendarView';
import { useHardwareBack } from './useHardwareBack';

/**
 * Finds events by their title, place or description. The server has no search,
 * so only the events on the phone are looked at, and the page says which.
 */
export function CalendarSearchPage({
  state,
  events,
  now,
  view: { status, offline, banner, reason },
  query,
  locale,
  onQueryChange,
  onOpenEvent,
  onRetry,
  onBack,
}: {
  readonly state: CalendarState;
  /** Every event that was read and whose calendar is on. */
  readonly events: readonly ProjectedCalendarEvent[];
  readonly now: WallDateTime;
  readonly view: CalendarStatus;
  readonly query: string;
  readonly locale: Locale;
  readonly onQueryChange: (query: string) => void;
  readonly onOpenEvent: (event: CalendarEventItem) => void;
  readonly onRetry: () => void;
  readonly onBack: () => void;
}) {
  useHardwareBack(onBack);
  const hasQuery = query.trim() !== '';
  const items = useMemo(
    () => (hasQuery ? toSearchItems(events, now, locale) : []),
    // The time only strikes out past events, which the list does not show.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [hasQuery, events, locale]
  );
  const months = loadedMonths(state.events, state.series);
  return (
    <CalendarSearchResultsView
      scopeKey="search"
      status={status}
      offline={offline}
      errorBanner={banner}
      errorDescription={reason}
      locale={locale}
      query={query}
      items={items}
      scopeNote={
        months.length > 0
          ? formatMessage(getMessages(locale).calendarSearchScope, {
              months: monthsText(months, locale),
            })
          : null
      }
      onQueryChange={onQueryChange}
      onOpenEvent={onOpenEvent}
      onRetry={onRetry}
      onBack={onBack}
    />
  );
}
