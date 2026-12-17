// @vitest-environment node
import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import { secureLocaleCookie } from './locale-cookie';
import { setResponseCookies } from './response-cookies';

const ROTATED =
  'sb-test-auth-token.0=renewed; Path=/; Domain=.tuturuuu.com; SameSite=lax';
const HOST_ONLY_CLEAR = 'sb-test-auth-token.0=; Path=/; Max-Age=0';

function responseWithSession() {
  const response = NextResponse.next();
  response.headers.append('set-cookie', ROTATED);
  response.headers.append('set-cookie', HOST_ONLY_CLEAR);
  return response;
}

describe('setResponseCookies', () => {
  it('keeps appended headers, in order, ahead of the new cookie', () => {
    const response = responseWithSession();
    setResponseCookies(response, [{ name: 'theme', value: 'dark' }]);

    expect(response.headers.getSetCookie()).toEqual([
      ROTATED,
      HOST_ONLY_CLEAR,
      'theme=dark; Path=/',
    ]);
  });

  it('keeps them through repeated writes of one cookie', () => {
    const response = responseWithSession();
    for (const value of ['light', 'dark', 'dark'])
      setResponseCookies(response, [{ name: 'theme', value }]);

    expect(response.headers.getSetCookie()).toEqual([
      ROTATED,
      HOST_ONLY_CLEAR,
      'theme=dark; Path=/',
    ]);
  });

  it('never keeps an earlier value of a cookie the write clears', () => {
    const response = responseWithSession();
    setResponseCookies(response, [
      { name: 'sb-test-auth-token.0', value: '', maxAge: 0 },
    ]);

    const cookies = response.headers.getSetCookie();
    expect(cookies).toEqual([HOST_ONLY_CLEAR]);
  });

  it('leaves a response alone when nothing is written', () => {
    const response = responseWithSession();
    setResponseCookies(response, []);
    expect(response.headers.getSetCookie()).toEqual([ROTATED, HOST_ONLY_CLEAR]);
  });

  it('lets the locale cookie be re-scoped beside a renewed session', () => {
    const response = NextResponse.next();
    response.cookies.set('NEXT_LOCALE', 'vi', { path: '/' });
    response.headers.append('set-cookie', ROTATED);
    secureLocaleCookie(response, 'https://store.tuturuuu.com');

    const cookies = response.headers.getSetCookie();
    expect(cookies).toContain(ROTATED);
    expect(
      cookies.filter((cookie) => cookie.startsWith('NEXT_LOCALE='))
    ).toEqual([expect.stringContaining('Secure')]);
  });
});
