import { describe, expect, it } from 'vitest';
import {
  excessMeetGuestCookies,
  isMeetGuestCookieName,
  meetGuestCookieName,
  readMeetGuestCookie,
} from './guest-cookie';
import { MEET_GUEST_COOKIE } from './guest-session';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const header = (count: number) =>
  Array.from(
    { length: count },
    (_, n) => `${meetGuestCookieName(id(n))}=value`
  ).join('; ');

describe('Meet guest cookies', () => {
  it('reads the meeting cookie before the shared one', () => {
    const cookies = new Map([
      [MEET_GUEST_COOKIE, { value: 'shared' }],
      [meetGuestCookieName(id(1)), { value: 'own' }],
    ]);
    expect(readMeetGuestCookie(cookies, id(1))).toBe('own');
    expect(readMeetGuestCookie(cookies, id(2))).toBe('shared');
    expect(readMeetGuestCookie(new Map(), id(1))).toBeUndefined();
  });

  it('recognises only guest cookie names', () => {
    expect(isMeetGuestCookieName(MEET_GUEST_COOKIE)).toBe(true);
    expect(isMeetGuestCookieName(meetGuestCookieName(id(1)))).toBe(true);
    expect(isMeetGuestCookieName('__Host-meet-guest-other')).toBe(false);
    expect(isMeetGuestCookieName('__Host-ttr_session')).toBe(false);
  });

  it('drops the oldest meetings past eight and nothing else', () => {
    expect(excessMeetGuestCookies(null, id(99))).toEqual([]);
    expect(excessMeetGuestCookies(header(7), id(99))).toEqual([]);
    expect(excessMeetGuestCookies(header(9), id(99))).toEqual([
      meetGuestCookieName(id(0)),
      meetGuestCookieName(id(1)),
    ]);
    // Rejoining a meeting keeps the other seven.
    expect(excessMeetGuestCookies(header(8), id(3))).toEqual([]);
    expect(
      excessMeetGuestCookies(
        `theme=dark; __Host-meet-guest-x=1; ${header(7)}`,
        id(99)
      )
    ).toEqual([]);
  });
});
