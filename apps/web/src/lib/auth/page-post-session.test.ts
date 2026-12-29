// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withWebProxyGuards } from '../web-proxy-guards';

vi.mock('../web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: vi.fn(),
}));
vi.mock('../office/office-page-gate', () => ({
  guardOfficePage: (_request: NextRequest, response: NextResponse) => response,
}));

const COOKIE = 'sb-project-auth-token';
const session = {
  access_token: 'access',
  expires_at: 2_000_000_000,
  refresh_token: 'refresh',
};
const encode = (value: object) =>
  `base64-${Buffer.from(JSON.stringify(value)).toString('base64url')}`;

/** The request headers a page gets, read from the proxy's answer. */
function forwarded(response: NextResponse) {
  const names = response.headers.get('x-middleware-override-headers');
  return names
    ? new Map(
        names
          .split(',')
          .map((name) => [
            name,
            response.headers.get(`x-middleware-request-${name}`),
          ])
      )
    : null;
}
function sessionIn(cookie: string | null | undefined) {
  const { cookies } = new NextRequest('https://tuturuuu.com', {
    headers: { cookie: cookie ?? '' },
  });
  const value = cookies.get(COOKIE)?.value.slice('base64-'.length) ?? '';
  return JSON.parse(Buffer.from(value, 'base64url').toString());
}
function send(
  path: string,
  method: string,
  answer: (request: NextRequest) => NextResponse = () => NextResponse.next(),
  value: object = session
) {
  return withWebProxyGuards(async (request) => answer(request))(
    new NextRequest(`https://tuturuuu.com${path}`, {
      headers: {
        cookie: `${COOKIE}=${encode(value)}; theme=dark`,
        'next-action': 'action',
      },
      method,
    })
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_STAGING', '0');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a form or action sent to a page', () => {
  it('gets the session without its refresh token', async () => {
    const response = await send('/personal', 'POST');
    const headers = forwarded(response);
    expect(sessionIn(headers?.get('cookie'))).toEqual({
      ...session,
      expires_at: 0,
      refresh_token: '',
    });
    // Every other header and cookie still arrives.
    expect(headers?.get('cookie')).toContain('theme=dark');
    expect(headers?.get('next-action')).toBe('action');
    // The browser keeps its own session.
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('keeps what the proxy already set for a rewritten page', async () => {
    const response = await send('/personal', 'POST', (request) => {
      const headers = new Headers(request.headers);
      headers.set('x-next-intl-locale', 'vi');
      headers.delete('next-action');
      const rewrite = NextResponse.rewrite(
        new URL('/vi/personal', request.url),
        { request: { headers } }
      );
      rewrite.cookies.set(COOKIE, 'renewed');
      return rewrite;
    });
    const headers = forwarded(response);
    expect(sessionIn(headers?.get('cookie')).refresh_token).toBe('');
    expect(headers?.get('x-next-intl-locale')).toBe('vi');
    expect(headers?.has('next-action')).toBe(false);
    expect(response.headers.get('x-middleware-rewrite')).toContain(
      '/vi/personal'
    );
    expect(response.cookies.get(COOKIE)?.value).toBe('renewed');
  });

  it.each([
    ['a page load', '/personal', 'GET', undefined, session],
    // Password and email changes save the session they use.
    ['an API request', '/api/v1/users/me/password', 'POST', undefined, session],
    [
      'an answer from the proxy',
      '/personal',
      'POST',
      () => NextResponse.redirect('https://tuturuuu.com/login'),
      session,
    ],
    [
      'a session without a refresh token',
      '/personal',
      'POST',
      undefined,
      { ...session, refresh_token: '' },
    ],
  ] as const)(
    'does not touch %s',
    async (_name, path, method, answer, value) => {
      expect(forwarded(await send(path, method, answer, value))).toBeNull();
    }
  );
});
