import type { CalendarEvent } from './types';

/** A calendar of the workspace, or one connected to it, and its switch. */
export interface CalendarSource {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

export interface CalendarSources {
  /** The workspace's own calendars; `sourceCalendarId` names one of them. */
  readonly calendars: readonly CalendarSource[];
  /** Calendars of connected accounts; `externalCalendarId` names one. */
  readonly connections: readonly CalendarSource[];
}

/**
 * Whether the person has the event's calendar switched on. The server also
 * sends the events of calendars that are off. An event without a calendar is
 * shown, and so is everything while there is no calendar to switch.
 */
export function isCalendarOn(
  event: Pick<CalendarEvent, 'sourceCalendarId' | 'externalCalendarId'>,
  { calendars, connections }: CalendarSources
): boolean {
  return (
    isOn(event.sourceCalendarId, calendars) &&
    isOn(event.externalCalendarId, connections)
  );
}

function isOn(
  id: string | null | undefined,
  sources: readonly CalendarSource[]
): boolean {
  return (
    !id ||
    sources.length === 0 ||
    // One calendar can be connected through two accounts.
    sources.some((source) => source.id === id && source.enabled)
  );
}
