/**
 * Identifies Meet's own server-to-server calls to the meet-realtime Worker.
 * Cloudflare bot management treats a request without a User-Agent as an
 * unidentified crawler, so every service call names itself.
 */
export const MEET_REALTIME_SERVICE_USER_AGENT =
  'TuturuuuMeetService/1.0 (+https://tuturuuu.com/meet)';

/** Bearer, JSON and service identity headers for a meet-realtime call. */
export function meetRealtimeServiceHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT,
  };
}
