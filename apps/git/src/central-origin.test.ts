import { readSatelliteCurrentUserFromRequest } from '@tuturuuu/satellite/auth-request';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The app reads its Web origin once, at import, and the Worker is always built
// for production.
const mocks = vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'production');
  return { signedIn: true, updateSession: vi.fn() };
});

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
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));
// The mocked provider revalidation records no user for the request, so the
// session's TOTP enrollment is given here: none.
vi.mock(
  '../../../packages/auth/src/proxy/verified-request-user',
  async (actual) => ({
    ...(await actual<
      typeof import('../../../packages/auth/src/proxy/verified-request-user')
    >()),
    peekVerifiedTotpFactor: () => false,
  })
);

import appConfig from '../start-bridge.config';
import { POST as refreshSession } from './app/api/auth/refresh-app-session/route';
import { POST as verifyToken } from './app/api/auth/verify-app-token/route';
import { proxy } from './proxy';

const CENTRAL = 'https://tuturuuu.com';
const policyKey = Symbol.for('tuturuuu.internalApi.webApiOriginPolicy');
const PROFILE = '/api/v1/users/me/profile?full=1';
const SESSION = 'sb-nzamlzqfdwaaxdefwraj-auth-token=session';

describe("the origin of Git's central API calls", () => {
  const central = vi.fn<typeof fetch>();
  const call = (env: Record<string, string | undefined>, path = PROFILE) =>
    createBridgeHandler({
      mounts: { app: 'git', rootHosts: ['git.tuturuuu.com'] },
      proxy,
      assets: () => ({ fetch: async () => new Response(null) }),
      centralApiOrigin: () => 'https://unreviewed.example',
      webApiOrigin: appConfig.webApiOrigin,
      refuseWebApiRedirects: appConfig.refuseWebApiRedirects,
      start: { fetch: async () => new Response(null, { status: 404 }) },
    })(
      new Request(`https://git.tuturuuu.com${path}`, {
        headers: { cookie: SESSION, host: 'git.tuturuuu.com' },
      }),
      env,
      { waitUntil() {} }
    );

  beforeEach(() => {
    mocks.signedIn = true;
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    mocks.updateSession.mockImplementation(async () => {
      const now = Math.floor(Date.now() / 1000);
      return {
        claims: mocks.signedIn
          ? {
              email: 'user@tuturuuu.com',
              exp: now + 3600,
              iat: now,
              session_id: 'session-1',
              sub: 'user-1',
            }
          : null,
        res: NextResponse.next(),
      };
    });
    central
      .mockReset()
      .mockImplementation(async () => Response.json({ id: 'user-1' }));
    vi.stubGlobal('fetch', central);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ['is absent', undefined],
    ['is blank', ''],
    ['names another origin', 'https://central.invalid'],
    ['names the older Web host', 'https://web.tutur3u.com'],
    ['is not a URL', 'not a url'],
  ])(
    'is the reviewed one when the stored setting %s',
    async (_label, stored) => {
      vi.stubEnv('INTERNAL_WEB_API_ORIGIN', stored);
      const response = await call({ INTERNAL_WEB_API_ORIGIN: stored });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ id: 'user-1' });
      expect(central).toHaveBeenCalledOnce();
      const [target, init] = central.mock.calls[0] ?? [];
      const sent = new Request(target as RequestInfo, init);
      expect(sent.url).toBe(`${CENTRAL}${PROFILE}`);
      // Server code that calls Web with the session resolves the same origin.
      const policy = (
        globalThis as Record<symbol, ((env: object) => string) | undefined>
      )[policyKey];
      expect(policy?.({ INTERNAL_WEB_API_ORIGIN: stored })).toBe(CENTRAL);
    }
  );

  it('is never contacted for a signed-out call', async () => {
    mocks.signedIn = false;
    const response = await call({
      INTERNAL_WEB_API_ORIGIN: 'https://central.invalid',
    });

    expect(response.status).toBe(401);
    expect(central).not.toHaveBeenCalled();
  });

  it('refuses a proxy that names another origin', async () => {
    const handler = createBridgeHandler({
      mounts: { app: 'git', rootHosts: ['git.tuturuuu.com'] },
      proxy: async (request: NextRequest) =>
        NextResponse.rewrite(
          new URL(request.nextUrl.pathname, 'https://central.invalid')
        ),
      assets: () => ({ fetch: async () => new Response(null) }),
      centralApiOrigin: () => CENTRAL,
      webApiOrigin: appConfig.webApiOrigin,
      start: { fetch: async () => new Response(null, { status: 404 }) },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handler(
      new Request(`https://git.tuturuuu.com${PROFILE}`, {
        headers: { cookie: SESSION },
      }),
      { INTERNAL_WEB_API_ORIGIN: 'https://central.invalid' },
      { waitUntil() {} }
    );
    log.mockRestore();

    expect(response.status).toBe(500);
    expect(central).not.toHaveBeenCalled();
  });

  it('keeps the session of a page when Web redirects its profile read', async () => {
    await call({});
    central.mockClear();
    // Answers as fetch does: a followed redirect asks the second address with
    // the same headers.
    const asked: Array<{ cookie: string | null; origin: string }> = [];
    central.mockImplementation(async (target, init) => {
      const sent = new Request(target as RequestInfo, init);
      const cookie = new Headers(init?.headers).get('cookie');
      asked.push({ cookie, origin: new URL(sent.url).origin });
      if (sent.redirect === 'manual')
        return new Response(null, {
          status: 307,
          headers: { location: 'https://central.invalid/' },
        });
      asked.push({ cookie, origin: 'https://central.invalid' });
      return Response.json({ id: 'user-1' });
    });
    const read = await readSatelliteCurrentUserFromRequest({
      request: {
        headers: new Headers({ cookie: SESSION, host: 'git.tuturuuu.com' }),
      },
      targetApp: 'git',
      getSupabaseSessionUser: async () => ({ id: 'user-1' }) as never,
    });

    expect(read.user?.id).toBe('user-1');
    expect(read.profileRead).toBe(false);
    expect(asked).toEqual([{ cookie: SESSION, origin: CENTRAL }]);
  });

  it('is the reviewed one for sign-in, sign-out and token checks', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    for (const name of [
      'NEXT_PUBLIC_WEB_APP_URL',
      'WEB_APP_URL',
      'NEXT_PUBLIC_APP_URL',
    ])
      vi.stubEnv(name, 'https://central.invalid');
    const { WEB_APP_URL } = await import('./constants/common');

    expect(WEB_APP_URL).toBe(CENTRAL);
  });

  it.each([
    ['verify-app-token', verifyToken, { token: 'one-use' }],
    ['refresh-app-session', refreshSession, { refreshToken: 'refresh' }],
  ])('keeps the token of %s when Web redirects', async (path, POST, body) => {
    central.mockImplementation(
      async () =>
        new Response(null, {
          status: 307,
          headers: { location: 'https://central.invalid/' },
        })
    );
    const response = await POST(
      new NextRequest(`https://git.tuturuuu.com/api/auth/${path}`, {
        body: JSON.stringify(body),
        method: 'POST',
      })
    );

    expect(response.status).toBe(401);
    expect(central).toHaveBeenCalledOnce();
    const [target, init] = central.mock.calls[0] ?? [];
    expect(new URL(String(target)).origin).toBe(CENTRAL);
    expect(init?.redirect).toBe('manual');
  });
});
