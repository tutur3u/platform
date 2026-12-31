import type { CalendarEvent } from './types';

/** A calendar of the workspace, or one connected to it, and its switch. */
export interface CalendarSource {
  /** What events call it. */
  readonly id: string;
  /** The row that holds its switch. */
  readonly key: string;
  /** Empty when the server has none. */
  readonly name: string;
  readonly enabled: boolean;
}

export interface WorkspaceCalendar extends CalendarSource {
  /** The server said that this person may not switch it. */
  readonly locked: boolean;
}

export interface ConnectedCalendar extends CalendarSource {
  /** The connected account it comes from, if any. */
  readonly accountId: string | null;
}

export interface CalendarSources {
  /** The workspace's own calendars; `sourceCalendarId` names one of them. */
  readonly calendars: readonly WorkspaceCalendar[];
  /** Calendars of connected accounts; `externalCalendarId` names one. */
  readonly connections: readonly ConnectedCalendar[];
}

/** An account this person connected to the workspace. */
export interface CalendarAccount {
  readonly id: string;
  readonly provider: string;
  /** Its address or name; empty when the server has neither. */
  readonly name: string;
}

/** Which switch of `CalendarSources` to set, and to what. */
export interface CalendarSwitch {
  readonly list: keyof CalendarSources;
  readonly key: string;
  readonly enabled: boolean;
}

export function withSwitch(
  sources: CalendarSources,
  { list, key, enabled }: CalendarSwitch
): CalendarSources {
  return {
    ...sources,
    [list]: sources[list].map((source) =>
      source.key === key ? { ...source, enabled } : source
    ),
  };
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
