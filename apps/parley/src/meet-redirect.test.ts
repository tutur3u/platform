import { expect, it } from 'vitest';
import {
  parleyMeetPath,
  parleyMeetRedirectEnabled,
  parleyMeetRedirectUrl,
} from './meet-redirect';

it('is off unless set to on', () => {
  expect(parleyMeetRedirectEnabled(undefined)).toBe(false);
  expect(parleyMeetRedirectEnabled('')).toBe(false);
  expect(parleyMeetRedirectEnabled('true')).toBe(false);
  expect(parleyMeetRedirectEnabled(' ON ')).toBe(true);
});

it.each([
  ['/', '/'],
  ['/en', '/en'],
  ['/vi/', '/vi'],
  ['/r/abc-def_12', '/r/abc-def_12'],
  ['/vi/r/abc', '/vi/r/abc'],
  ['/r/abc/preview', '/r/abc/preview'],
  ['/r/abc/other', '/'],
  ['/r/bad%20code', '/'],
  ['/sessions', '/personal/meetings'],
  ['/sessions/new', '/personal/meetings'],
  [
    '/en/sessions/5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    '/en/personal/meetings/5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  ],
  ['/scenarios/5e5217de-9bb3-4e20-8d99-526ad3e7e34f', '/personal/meetings'],
  ['/manage/scenarios', '/personal/meetings'],
  ['/vi/unknown/page', '/vi'],
])('maps %s to %s', (from, to) => {
  expect(parleyMeetPath(from)).toBe(to);
});

it.each([
  '/api/meet-call/room/token',
  '/api/auth/verify-app-token',
  '/login',
  '/en/login',
  '/verify-token',
  '/vi/access-denied',
  '/_next/static/chunk.js',
  '/robots.txt',
])('keeps %s on Parley', (path) => {
  expect(parleyMeetPath(path)).toBeNull();
});

it('carries the query string to the Meet origin', () => {
  const target = parleyMeetRedirectUrl(
    new URL('https://parley.tuturuuu.com/vi/r/abc?notes=1'),
    (path) => `https://meet.tuturuuu.com${path}`
  );
  expect(target?.href).toBe('https://meet.tuturuuu.com/vi/r/abc?notes=1');
  expect(
    parleyMeetRedirectUrl(
      new URL('https://parley.tuturuuu.com/login?next=/'),
      (path) => `https://meet.tuturuuu.com${path}`
    )
  ).toBeNull();
});
