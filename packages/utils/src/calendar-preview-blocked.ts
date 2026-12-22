import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';

/** An event that also lives in a Google or Outlook calendar. */
export function isProviderCalendarEvent(event: {
  external_event_id?: string | null;
  google_event_id?: string | null;
  provider?: string | null;
}) {
  if (event.provider && event.provider !== 'tuturuuu') return true;
  return Boolean(event.external_event_id || event.google_event_id);
}

/** Provider meetings are fixed commitments, even when their local copy is unlocked. */
export function calendarPreviewBlockedEvents(
  events: CalendarEvent[],
  now: Date,
  habitEventIds: Set<string>
) {
  return events
    .filter((event) => {
      if (event._isPreview) return false;
      if (event.locked || isProviderCalendarEvent(event)) return true;
      if (
        event.source?.provider === 'google' ||
        event.source?.provider === 'microsoft'
      )
        return true;
      return new Date(event.start_at) < now || habitEventIds.has(event.id);
    })
    .map(({ id, start_at, end_at }) => ({ id, start_at, end_at }));
}
