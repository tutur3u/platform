import './required-mfa-test-fixture';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ updateSession: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              email: 'user@tuturuuu.com',
              email_confirmed_at: '2026-06-01T00:00:00.000Z',
              id,
            },
          },
          error: null,
        }),
      },
    },
  }),
  createClient: async () => ({
    auth: {
      mfa: { listFactors: async () => ({ data: { totp: [] } }) },
    },
  }),
}));

import {
  APP_SESSION_COOKIE_NAME,
  clearSupabaseAuthCookies,
  hasSupportedSupabaseAuthCookie,
} from '../app-session';
import {
  createCentralizedAuthProxy,
  getRequestHeadersWithResponseCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from './index';

const AUTH_COOKIE = 'sb-nzamlzqfdwaaxdefwraj-auth-token.0';
const FOREIGN_COOKIE = 'sb-anotherproject-auth-token';
const HOST_ONLY_CLEAR = `${AUTH_COOKIE}=; Path=/; Max-Age=0`;

function createRequest(path: string) {
  return new NextRequest(`https://store.tuturuuu.com${path}`, {
    headers: {
      cookie: `${AUTH_COOKIE}=expired; ${FOREIGN_COOKIE}=stale`,
      host: 'store.tuturuuu.com',
    },
  });
}

/** What `updateSession` returns after the provider renewed the session. */
function renewedSession() {
  const res = NextResponse.next();
  res.cookies.set(AUTH_COOKIE, 'renewed', {
    domain: '.tuturuuu.com',
    path: '/',
    sameSite: 'lax',
  });
  res.headers.append('set-cookie', HOST_ONLY_CLEAR);
  const now = Math.floor(Date.now() / 1000);
  return {
    claims: {
      email: 'user@tuturuuu.com',
      exp: now + 3600,
      iat: now,
      session_id: 'session-1',
      sub: 'user-1',
    },
    res,
  };
}

function expectRenewedSession(response: NextResponse) {
  const cookies = response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith(`${AUTH_COOKIE}=`));
  expect(cookies).toEqual([
    expect.stringMatching(/=renewed;.*Domain=\.tuturuuu\.com/u),
    HOST_ONLY_CLEAR,
  ]);
}

describe('a Supabase session renewed by an app proxy', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    mocks.updateSession.mockImplementation(async () => renewedSession());
  });

  it('reaches the browser on an API response', async () => {
    const result = await refreshAppSessionForRequest(
      createRequest('/api/v1/users/me/profile'),
      { sessionMode: 'supabase-first', targetApp: 'storefront' }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectRenewedSession(result.response);
    expect(result.response.cookies.get(APP_SESSION_COOKIE_NAME)?.value).toBe(
      ''
    );
  });

  it('reaches the browser on a page response that also clears stale cookies', async () => {
    const request = createRequest('/demo/orders');
    const result = await refreshAppSessionForRequest(request, {
      sessionMode: 'supabase-first',
      targetApp: 'storefront',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const page = NextResponse.next();
    propagateAuthCookies(result.response, page);
    clearSupabaseAuthCookies(request, page);

    expectRenewedSession(page);
    expect(page.cookies.get(FOREIGN_COOKIE)?.value).toBe('');
  });

  it('reaches the browser through the centralized proxy', async () => {
    const proxy = createCentralizedAuthProxy({
      appSession: { sessionMode: 'supabase-first', targetApp: 'storefront' },
      canonicalOrigins: ['https://store.tuturuuu.com'],
      mfa: { enabled: false },
      webAppUrl: 'https://tuturuuu.com',
    });

    expectRenewedSession(await proxy(createRequest('/demo/orders')));
  });
});

// `updateSession` writes a host-only clear for every session cookie it read,
// renewed or not, and puts the current value on the request.
describe('the request an app forwards after its session was checked', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
  });

  const checked = (value: string | null) => async (request: NextRequest) => {
    const { claims, res: renewed } = renewedSession();
    if (value) {
      request.cookies.set(AUTH_COOKIE, value);
      return { claims, res: renewed };
    }
    const res = NextResponse.next();
    res.headers.append('set-cookie', HOST_ONLY_CLEAR);
    return { claims, res };
  };

  it.each([
    ['still valid', null, 'expired'],
    ['renewed', 'renewed', 'renewed'],
  ])('carries a session that was %s', async (_, value, expected) => {
    mocks.updateSession.mockImplementation(checked(value));
    const proxy = createCentralizedAuthProxy({
      appSession: { sessionMode: 'supabase-first', targetApp: 'tasks' },
      canonicalOrigins: ['https://store.tuturuuu.com'],
      mfa: { enabled: false },
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = createRequest('/demo/orders');
    const headers = getRequestHeadersWithResponseCookies(
      request,
      await proxy(request)
    );

    expect(headers.get('cookie')).toContain(`${AUTH_COOKIE}=${expected}`);
    expect(hasSupportedSupabaseAuthCookie({ headers })).toBe(true);
  });

  it('drops a session the response clears for the shared domain', () => {
    const request = createRequest('/demo/orders');
    const response = NextResponse.next();
    response.headers.append(
      'set-cookie',
      `${AUTH_COOKIE}=; Domain=.tuturuuu.com; Path=/; Max-Age=0`
    );

    expect(
      getRequestHeadersWithResponseCookies(request, response).get('cookie')
    ).toBe(`${FOREIGN_COOKIE}=stale`);
  });

  it('drops a host-only session cookie on a host without a shared domain', () => {
    const request = new NextRequest('https://store.example.test/demo', {
      headers: { cookie: `${AUTH_COOKIE}=a`, host: 'store.example.test' },
    });
    const response = NextResponse.next();
    response.headers.append('set-cookie', HOST_ONLY_CLEAR);

    expect(
      getRequestHeadersWithResponseCookies(request, response).get('cookie')
    ).toBeNull();
  });
});
