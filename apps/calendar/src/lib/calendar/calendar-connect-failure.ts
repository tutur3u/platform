/** Why connecting a provider calendar ended without a connection. */
export const CALENDAR_CONNECT_FAILURES = [
  'account',
  'cancelled',
  'expired',
  'provider_account',
  'scope',
  'session',
  'unavailable',
] as const;
export type CalendarConnectFailure = (typeof CALENDAR_CONNECT_FAILURES)[number];

/** Set beside `provider` on the Calendar page that a failed connection opens. */
export const CALENDAR_CONNECT_ERROR_PARAM = 'connect_error';

export function parseCalendarConnectFailure(
  value: string | null
): CalendarConnectFailure | null {
  return CALENDAR_CONNECT_FAILURES.find((reason) => reason === value) ?? null;
}
