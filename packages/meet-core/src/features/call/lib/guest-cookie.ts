import { MEET_GUEST_COOKIE } from './guest-session';

/**
 * Meetings one browser stays a guest in. Every request to the site carries
 * these cookies, so joining one more forgets the oldest.
 */
export const MEET_GUEST_COOKIE_MEETINGS = 8;

const MEETING_COOKIE =
  /^__Host-meet-guest-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/**
 * Each meeting has its own cookie, so joining one never ends another. Cookie
 * names are case-sensitive and a meeting id in a URL is not.
 */
export function meetGuestCookieName(meetingId: string) {
  return `${MEET_GUEST_COOKIE}-${meetingId.toLowerCase()}`;
}

export function isMeetGuestCookieName(name: string) {
  return name === MEET_GUEST_COOKIE || MEETING_COOKIE.test(name);
}

/**
 * The guest cookie for a meeting, or the one shared name that sessions issued
 * without a meeting in the name use. The value proves nothing by itself:
 * `verifyMeetGuestSession` accepts it only for the meeting it was signed for.
 */
export function readMeetGuestCookie(
  cookies: { get: (name: string) => { value: string } | undefined },
  meetingId: string
) {
  return (
    cookies.get(meetGuestCookieName(meetingId))?.value ||
    cookies.get(MEET_GUEST_COOKIE)?.value
  );
}

/**
 * Other meetings' cookies to drop when this browser joins `meetingId`.
 * Browsers list cookies oldest first.
 */
export function excessMeetGuestCookies(
  cookieHeader: string | null,
  meetingId: string
) {
  const own = meetGuestCookieName(meetingId);
  const others = (cookieHeader ?? '')
    .split(';')
    .map((pair) => pair.split('=', 1)[0]?.trim() ?? '')
    .filter((name) => MEETING_COOKIE.test(name) && name !== own);
  return others.slice(
    0,
    Math.max(0, others.length - (MEET_GUEST_COOKIE_MEETINGS - 1))
  );
}
