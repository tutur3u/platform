import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
              app_metadata: {},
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
    auth: { mfa: { listFactors: async () => ({ data: { totp: [] } }) } },
  }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: async () => null,
  hasAuthenticatedBearerToken: () => false,
  isTrustedProxyBypassRequest: () => false,
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => {
    const response = NextResponse.next();
    response.cookies.set('NEXT_LOCALE', 'vi', { path: '/' });
    return response;
  },
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

const AUTH_COOKIE = 'sb-nzamlzqfdwaaxdefwraj-auth-token';
const HOST_ONLY_CLEAR = `${AUTH_COOKIE}=; Path=/; Max-Age=0`;

/** What the session refresh returns after the provider renewed the session. */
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

const signedIn = (path: string) => ({
  headers: {
    cookie: `${AUTH_COOKIE}=expired`,
    host: 'git.tuturuuu.com',
  },
  url: `https://git.tuturuuu.com${path}`,
});

const sessionCookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith(`${AUTH_COOKIE}=`));

const RENEWED = [
  expect.stringMatching(/=renewed;.*Domain=\.tuturuuu\.com/u),
  HOST_ONLY_CLEAR,
];

describe('a signed-in Git request whose session was renewed', () => {
  beforeEach(() => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    mocks.updateSession.mockImplementation(async (request: NextRequest) => {
      request.cookies.set(AUTH_COOKIE, 'renewed');
      return renewedSession();
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps the renewed session on a page that also sets the locale', async () => {
    const { url, headers } = signedIn('/-/settings');
    const response = await proxy(new NextRequest(url, { headers }));

    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(sessionCookies(response)).toEqual(RENEWED);
    const locale = response.headers
      .getSetCookie()
      .filter((cookie) => cookie.startsWith('NEXT_LOCALE='));
    expect(locale).toHaveLength(1);
    expect(locale[0]).toMatch(/^NEXT_LOCALE=vi;/u);
    expect(locale[0]).not.toMatch(/domain=/iu);
  });
});
