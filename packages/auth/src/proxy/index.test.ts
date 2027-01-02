import './required-mfa-test-fixture';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyAppCoordinationToken } from '../app-coordination';
import {
  APP_SESSION_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  createAppSessionToken,
  createAppSessionTokenPair,
  WEB_APP_SESSION_COOKIE_NAME,
} from '../app-session';
import {
  MFA_MOBILE_APPROVAL_COOKIE_NAME,
  MFA_MOBILE_APPROVAL_KIND,
} from '../mfa-mobile-approval';
import {
  consumeVerifyTokenRequest,
  createCentralizedAuthProxy,
  getRequestHeadersWithResponseCookies,
  normalizeAuthRedirectPath,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from './index';

const getMiddlewareRequestHeader = (
  response: NextResponse,
  headerName: string
) => response.headers.get(`x-middleware-request-${headerName}`);
const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  updateSession: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: (...args: Parameters<typeof mocks.updateSession>) =>
    mocks.updateSession(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
  createClient: (...args: Parameters<typeof mocks.createClient>) =>
    mocks.createClient(...args),
}));

// SR-926: re-mints read the confirmed Auth email for the subject.
const authUserById = vi.fn(async (id: string) => ({
  data: {
    user: {
      email: 'user@tuturuuu.com',
      email_confirmed_at: '2026-06-01T00:00:00.000Z',
      id,
    },
  },
  error: null as { message: string } | null,
}));

describe('auth proxy redirect helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.stubEnv('PORT', '');
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    mocks.updateSession.mockResolvedValue({
      claims: null,
      res: NextResponse.next(),
    });
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({ data: { totp: [] } }),
        },
      },
    });
    mocks.createAdminClient.mockResolvedValue({
      auth: { admin: { getUserById: authUserById } },
      from: vi.fn(),
    });
  });

  it('propagates raw Set-Cookie headers for same-name auth cookie updates', () => {
    const source = NextResponse.next();
    const target = NextResponse.next();

    source.headers.append(
      'set-cookie',
      'sb-test-auth-token.0=chunk; Path=/; Domain=.tuturuuu.com; SameSite=lax'
    );
    source.headers.append(
      'set-cookie',
      'sb-test-auth-token.0=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0'
    );

    propagateAuthCookies(source, target);

    const setCookie = target.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(
      'sb-test-auth-token.0=chunk; Path=/; Domain=.tuturuuu.com'
    );
    expect(setCookie).toContain(
      'sb-test-auth-token.0=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0'
    );
  });

  it('splits combined fallback Set-Cookie headers before propagation', () => {
    const headers = new Headers();
    headers.append(
      'set-cookie',
      [
        'sb-test-auth-token.0=chunk; Path=/; Domain=.tuturuuu.com; SameSite=lax',
        'sb-test-auth-token.0=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0',
      ].join(', ')
    );
    Object.defineProperty(headers, 'getSetCookie', {
      configurable: true,
      value: undefined,
    });
    const source = {
      cookies: { getAll: () => [] },
      headers,
    } as unknown as NextResponse;
    const target = NextResponse.next();

    propagateAuthCookies(source, target);
    expect(target.headers.getSetCookie?.()).toEqual([
      'sb-test-auth-token.0=chunk; Path=/; Domain=.tuturuuu.com; SameSite=lax',
      'sb-test-auth-token.0=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0',
    ]);
  });

  it('replays middleware request header overrides before satellite proxies read app sessions', () => {
    const request = new NextRequest('https://cms.tuturuuu.com/', {
      headers: {
        cookie: 'theme=dark',
      },
    });
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('authorization', 'Bearer app-session-token');
    const response = NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });

    const headers = getRequestHeadersWithResponseCookies(request, response);
    expect(headers.get('authorization')).toBe('Bearer app-session-token');
    expect(headers.get('cookie')).toBe('theme=dark');
  });

  it('applies response cookies on top of middleware request header overrides', () => {
    const request = new NextRequest('https://cms.tuturuuu.com/', {
      headers: {
        cookie: 'theme=dark',
      },
    });
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('authorization', 'Bearer app-session-token');
    const response = NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
    response.headers.append('set-cookie', 'theme=light; Path=/');

    const headers = getRequestHeadersWithResponseCookies(request, response);
    expect(headers.get('authorization')).toBe('Bearer app-session-token');
    expect(headers.get('cookie')).toBe('theme=light');
  });

  it('flattens nested login and verify-token redirect chains', () => {
    const nestedTarget = encodeURIComponent(
      '/verify-token?nextUrl=%2Fworkspace%2Fdemo%3Ftab%3Dmail'
    );

    expect(
      normalizeAuthRedirectPath(
        `/login?returnUrl=${nestedTarget}`,
        'https://tuturuuu.com'
      )
    ).toBe('/workspace/demo?tab=mail');
  });

  it('rejects slash-backslash redirects that parse as cross-origin URLs', () => {
    expect(
      normalizeAuthRedirectPath(
        '/\\\\evil.example',
        'https://learn.tuturuuu.com'
      )
    ).toBe('/');
    expect(
      normalizeAuthRedirectPath(
        '/%5C%5Cevil.example',
        'https://learn.tuturuuu.com'
      )
    ).toBe('/');
  });

  describe('consumeVerifyTokenRequest', () => {
    it('redirects missing-token verifier requests to a safe nextUrl without fetching', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'https://calendar.tuturuuu.com/verify-token?nextUrl=%2Fpersonal%3Fview%3Dweek'
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response?.status).toBe(307);
      expect(response?.headers.get('location')).toBe(
        'https://calendar.tuturuuu.com/personal?view=week'
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('falls back for unsafe nextUrl values before redirecting', async () => {
      const request = new NextRequest(
        'https://calendar.tuturuuu.com/verify-token?nextUrl=https%3A%2F%2Fevil.test'
      );

      const response = await consumeVerifyTokenRequest(request, {
        fallbackPath: '/fallback',
      });

      expect(response?.headers.get('location')).toBe(
        'https://calendar.tuturuuu.com/fallback'
      );
    });

    it('posts the token to the local verifier and carries verifier cookies onto the redirect', async () => {
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append(
        'set-cookie',
        'tuturuuu_app_session=ttr_app_local; Path=/; HttpOnly'
      );
      headers.append(
        'set-cookie',
        'tuturuuu_web_app_session=ttr_app_web; Path=/; HttpOnly'
      );
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            appSessionCreated: true,
            userId: 'user-1',
            valid: true,
          }),
          { headers, status: 200 }
        )
      );
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'https://calendar.tuturuuu.com/verify-token?token=copy-token&nextUrl=%2Fpersonal'
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response?.headers.get('location')).toBe(
        'https://calendar.tuturuuu.com/personal'
      );
      expect(fetchMock).toHaveBeenCalledWith(
        new URL('/api/auth/verify-app-token', 'https://calendar.tuturuuu.com'),
        expect.objectContaining({
          body: JSON.stringify({ token: 'copy-token' }),
          method: 'POST',
        })
      );
      const setCookie = response?.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain('tuturuuu_app_session=ttr_app_local');
      expect(setCookie).toContain('tuturuuu_web_app_session=ttr_app_web');
    });

    it('never redeems a handoff token on an apex mount', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd.supabase.co');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'https://tuturuuu.com/learn/verify-token?token=copy-token&nextUrl=%2Fpersonal',
        {
          headers: {
            cookie: 'sb-abcd-auth-token.0=shared; sb-abcd-auth-token.1=rest',
          },
          nextConfig: { basePath: '/learn' },
        }
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(response?.headers.get('location')).toBe(
        'https://tuturuuu.com/learn/personal'
      );
      // The shared root session cookie is never cleared on the apex.
      expect(response?.headers.getSetCookie() ?? []).toEqual([]);
    });

    it('never clears any Supabase cookie on an apex mount, even a foreign one', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd.supabase.co');
      const request = new NextRequest(
        'https://tuturuuu.com/learn/verify-token?nextUrl=%2Fpersonal',
        {
          headers: {
            cookie: 'sb-abcd-auth-token=shared; sb-other-auth-token=stale',
          },
          nextConfig: { basePath: '/learn' },
        }
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response?.headers.get('location')).toBe(
        'https://tuturuuu.com/learn/personal'
      );
      expect(response?.headers.getSetCookie() ?? []).toEqual([]);
    });

    it('lets the client verifier page handle Portless verify-token requests', async () => {
      vi.stubEnv('PORT', '4725');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'https://chat.tuturuuu.localhost/verify-token?token=copy-token&nextUrl=%2Fpersonal'
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('lets the client verifier page handle direct localhost app ports', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'http://localhost:7809/verify-token?token=copy-token&nextUrl=%2Fpersonal'
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('detects Portless verify-token requests from forwarded hosts', async () => {
      vi.stubEnv('PORT', '4725');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const request = new NextRequest(
        'http://127.0.0.1:4725/verify-token?token=copy-token&nextUrl=%2Fpersonal',
        {
          headers: {
            'x-forwarded-host': 'chat.tuturuuu.localhost',
            'x-forwarded-proto': 'https',
          },
        }
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('clears stale Supabase cookies and redirects home when verification fails', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            Response.json({ error: 'Invalid token' }, { status: 401 })
          )
      );
      const request = new NextRequest(
        'https://calendar.tuturuuu.com/verify-token?token=bad-token&nextUrl=%2Fpersonal',
        {
          headers: {
            cookie: 'sb-project-auth-token=stale',
          },
        }
      );

      const response = await consumeVerifyTokenRequest(request);

      expect(response?.headers.get('location')).toBe(
        'https://calendar.tuturuuu.com/'
      );
      expect(response?.headers.get('set-cookie')).toContain(
        'sb-project-auth-token=;'
      );
    });

    it('returns null for non verifier paths', async () => {
      const response = await consumeVerifyTokenRequest(
        new NextRequest('https://calendar.tuturuuu.com/personal')
      );

      expect(response).toBeNull();
    });
  });

  it('redirects unauthenticated users through the public origin instead of the internal bind host', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://tuturuuu.com'],
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('http://0.0.0.0:7803/mail', {
      headers: {
        host: '0.0.0.0:7803',
        'x-forwarded-host': 'tuturuuu.com',
        'x-forwarded-proto': 'https',
      },
    });

    const response = await authProxy(request);
    const location = response.headers.get('location');

    expect(location).toBeTruthy();
    expect(location).toContain('https://tuturuuu.com/login?returnUrl=');
    expect(location).toContain(
      encodeURIComponent('https://tuturuuu.com/verify-token?nextUrl=%2Fmail')
    );
    expect(location).not.toContain('0.0.0.0:7803');
  });

  it('lets aal1 sessions through when a consumed mobile MFA approval cookie is valid', async () => {
    const validUntil = new Date(Date.now() + 60_000).toISOString();
    const builder = {
      eq: vi.fn(() => builder),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          approval_metadata: {
            approverSessionId: 'session-1',
            mobileMfaValidUntil: validUntil,
          },
          approver_user_id: 'user-1',
          request_metadata: { kind: MFA_MOBILE_APPROVAL_KIND },
          status: 'consumed',
        },
        error: null,
      }),
      select: vi.fn(() => builder),
    };
    const adminClient = {
      from: vi.fn(() => builder),
    };

    mocks.updateSession.mockResolvedValue({
      claims: { aal: 'aal1', session_id: 'session-1', sub: 'user-1' },
      res: NextResponse.next(),
    });
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({
            data: { totp: [{ status: 'verified' }] },
          }),
        },
      },
    });
    mocks.createAdminClient.mockResolvedValue(adminClient);

    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://tuturuuu.com'],
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://tuturuuu.com/mail', {
      headers: {
        cookie: `${MFA_MOBILE_APPROVAL_COOKIE_NAME}=challenge-1.secret-1`,
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toBeNull();
    expect(adminClient.from).toHaveBeenCalledWith('qr_login_challenges');
  });

  it('redirects aal1 sessions when a mobile MFA approval cookie belongs to a different login session', async () => {
    const validUntil = new Date(Date.now() + 60_000).toISOString();
    const builder = {
      eq: vi.fn(() => builder),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          approval_metadata: {
            approverSessionId: 'session-1',
            mobileMfaValidUntil: validUntil,
          },
          approver_user_id: 'user-1',
          request_metadata: { kind: MFA_MOBILE_APPROVAL_KIND },
          status: 'consumed',
        },
        error: null,
      }),
      select: vi.fn(() => builder),
    };

    mocks.updateSession.mockResolvedValue({
      claims: { aal: 'aal1', session_id: 'session-2', sub: 'user-1' },
      res: NextResponse.next(),
    });
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({
            data: { totp: [{ status: 'verified' }] },
          }),
        },
      },
    });
    mocks.createAdminClient.mockResolvedValue({
      from: vi.fn(() => builder),
    });

    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://tuturuuu.com'],
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://tuturuuu.com/mail', {
      headers: {
        cookie: `${MFA_MOBILE_APPROVAL_COOKIE_NAME}=challenge-1.secret-1`,
      },
    });

    const response = await authProxy(request);
    const location = response.headers.get('location') ?? '';
    const setCookie = response.headers.get('set-cookie') ?? '';

    expect(location).toContain('https://tuturuuu.com/login?');
    expect(location).toContain('mfa=required');
    expect(setCookie).toContain(`${MFA_MOBILE_APPROVAL_COOKIE_NAME}=;`);
    expect(setCookie).toContain('Max-Age=0');
  });

  it('lets registered apps through with a valid app-session cookie without refreshing Supabase auth', async () => {
    const { token } = createAppSessionToken({
      targetApp: 'learn',
      userId: 'user-1',
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { sessionMode: 'supabase-first', targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: `${APP_SESSION_COOKIE_NAME}=${token}`,
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toBeNull();
    expect(getMiddlewareRequestHeader(response, 'authorization')).toBe(
      `Bearer ${token}`
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('uses shared Supabase auth on registered Tuturuuu apps and clears app-session cookies', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    const session = createAppSessionTokenPair({
      targetApp: 'learn',
      userId: 'user-1',
    });
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        aal: 'aal1',
        exp: 1_767_225_600,
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { sessionMode: 'supabase-first', targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${session.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${session.refresh.token}`,
          'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
        ].join('; '),
      },
    });

    const response = await authProxy(request);
    const setCookie = response.headers.get('set-cookie') ?? '';

    expect(response.headers.get('location')).toBeNull();
    expect(mocks.updateSession).toHaveBeenCalledWith(request);
    expect(setCookie).toContain(`${APP_SESSION_COOKIE_NAME}=;`);
    expect(setCookie).toContain(`${APP_SESSION_REFRESH_COOKIE_NAME}=;`);
    expect(setCookie).toContain('Max-Age=0');
    expect(getMiddlewareRequestHeader(response, 'authorization')).toMatch(
      /^Bearer /
    );
  });

  it('keeps the app-session fallback when shared Supabase auth has no claims', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    const { token } = createAppSessionToken({
      targetApp: 'learn',
      userId: 'user-1',
    });
    mocks.updateSession.mockResolvedValueOnce({
      claims: null,
      res: NextResponse.next(),
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { sessionMode: 'supabase-first', targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${token}`,
          'sb-nzamlzqfdwaaxdefwraj-auth-token=stale-session',
        ].join('; '),
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toBeNull();
    expect(mocks.updateSession).toHaveBeenCalledWith(request);
    expect(response.headers.get('set-cookie') ?? '').not.toContain(
      `${APP_SESSION_COOKIE_NAME}=;`
    );
    expect(getMiddlewareRequestHeader(response, 'authorization')).toBe(
      `Bearer ${token}`
    );
  });

  it('refreshes registered app sessions when the access cookie is near expiry', async () => {
    const oldSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:00.000Z'),
        policy: {
          internalAppAccessTtlSeconds: 600,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
      }
    );
    const newSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:09:00.000Z'),
      }
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ appSessionCreated: true }), {
        headers: {
          'set-cookie': `${APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
        },
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: {
        now: new Date('2026-01-01T00:08:30.000Z'),
        targetApp: 'learn',
      },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
        ].join('; '),
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toContain(
      `${APP_SESSION_COOKIE_NAME}=ttr_app_`
    );
    expect(getMiddlewareRequestHeader(response, 'authorization')).toBe(
      `Bearer ${newSession.access.token}`
    );
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('/api/auth/refresh-app-session', 'https://learn.tuturuuu.com'),
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('refreshes locally when a coordinated app is missing the Web-issued access cookie', async () => {
    const oldSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:00.000Z'),
        policy: {
          internalAppAccessTtlSeconds: 3600,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
      }
    );
    const newSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:01:00.000Z'),
      }
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ appSessionCreated: true }), {
        headers: [
          [
            'set-cookie',
            `${APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
          ],
          [
            'set-cookie',
            `${WEB_APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
          ],
        ],
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
        ].join('; '),
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      now: new Date('2026-01-01T00:01:00.000Z'),
      requireWebAppSession: true,
      targetApp: 'learn',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.refreshed).toBe(true);
    expect(result.ok && result.requestHeaders?.get('cookie')).toContain(
      `${WEB_APP_SESSION_COOKIE_NAME}=ttr_app_`
    );
    expect(result.ok && result.requestHeaders?.get('authorization')).toBe(
      `Bearer ${newSession.access.token}`
    );
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('/api/auth/refresh-app-session', 'https://learn.tuturuuu.com'),
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('uses shared Supabase auth in supabase-first refresh mode without issuing app-session cookies', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    const oldSession = createAppSessionTokenPair({
      targetApp: 'mail',
      userId: 'user-1',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        email: 'user@tuturuuu.com',
        exp: 1_767_225_600,
        iat: 1_767_222_000,
        session_id: 'session-1',
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const request = new NextRequest('https://mail.tuturuuu.com/api/messages', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
          'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
        ].join('; '),
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      sessionMode: 'supabase-first',
      targetApp: 'mail',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.refreshed).toBe(false);
    expect(result.ok && result.claims.sub).toBe('user-1');
    expect(result.ok && result.claims.target_app).toBe('mail');
    expect(
      result.ok && result.response.cookies.get(APP_SESSION_COOKIE_NAME)?.value
    ).toBe('');
    expect(result.ok && result.requestHeaders?.get('authorization')).toMatch(
      /^Bearer /
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.updateSession).toHaveBeenCalledWith(request);
  });

  it('rejects Supabase-first refresh when an aal1 session still requires MFA', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    vi.stubGlobal('fetch', vi.fn());
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({
            data: { totp: [{ status: 'verified' }] },
          }),
        },
      },
    });
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        aal: 'aal1',
        email: 'user@tuturuuu.com',
        exp: 1_767_225_600,
        iat: 1_767_222_000,
        session_id: 'session-1',
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const request = new NextRequest('https://mail.tuturuuu.com/api/messages', {
      headers: {
        cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      sessionMode: 'supabase-first',
      targetApp: 'mail',
    });

    expect(result).toMatchObject({
      error: 'MFA required',
      ok: false,
    });
  });

  it('re-mints a supabase-first session with the Auth email, not the provider claim (SR-926)', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    vi.stubGlobal('fetch', vi.fn());
    // An expired session gets a one-second token, which a slow run outlives.
    const nowSeconds = Math.floor(Date.now() / 1000);
    authUserById.mockImplementationOnce(async (id: string) => ({
      data: {
        user: {
          email: 'Owner@Tuturuuu.com',
          email_confirmed_at: '2026-06-01T00:00:00.000Z',
          id,
        },
      },
      error: null,
    }));
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        email: 'sr926-forged@attacker.example',
        exp: nowSeconds + 3600,
        iat: nowSeconds,
        session_id: 'session-1',
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const request = new NextRequest('https://mail.tuturuuu.com/api/messages', {
      headers: {
        cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      sessionMode: 'supabase-first',
      targetApp: 'mail',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.claims.email).toBe('owner@tuturuuu.com');
    const bearer = result.ok
      ? (result.requestHeaders?.get('authorization') ?? '').replace(
          /^Bearer /u,
          ''
        )
      : '';
    const verification = verifyAppCoordinationToken(bearer, {
      secret: 'test-secret',
    });
    expect(verification.ok && verification.claims.email).toBe(
      'owner@tuturuuu.com'
    );
    expect(authUserById).toHaveBeenCalledWith('user-1');
  });

  it('refuses a supabase-first re-mint when Auth cannot be read (SR-926)', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    vi.stubGlobal('fetch', vi.fn());
    authUserById.mockImplementationOnce(async () => ({
      data: { user: null as never },
      error: { message: 'down' },
    }));
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        email: 'sr926-forged@attacker.example',
        exp: 1_767_225_600,
        iat: 1_767_222_000,
        session_id: 'session-1',
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const request = new NextRequest('https://mail.tuturuuu.com/api/messages', {
      headers: {
        cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      sessionMode: 'supabase-first',
      targetApp: 'mail',
    });

    expect(result).toMatchObject({
      error: 'Account assurance unavailable',
      ok: false,
    });
  });

  it('uses the local HTTP app port for Portless app-session refresh self-fetches', async () => {
    vi.stubEnv('PORT', '7812');
    const oldSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:00.000Z'),
        policy: {
          internalAppAccessTtlSeconds: 1,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
      }
    );
    const newSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:02.000Z'),
      }
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ appSessionCreated: true }), {
        headers: {
          'set-cookie': `${APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
        },
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = new NextRequest(
      'https://learn.tuturuuu.localhost/dashboard',
      {
        headers: {
          cookie: [
            `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
            `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
          ].join('; '),
        },
      }
    );

    const result = await refreshAppSessionForRequest(request, {
      now: new Date('2026-01-01T00:00:02.000Z'),
      targetApp: 'learn',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.refreshed).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('/api/auth/refresh-app-session', 'http://127.0.0.1:7812'),
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('uses the local HTTP app port for forwarded Portless refresh self-fetches', async () => {
    vi.stubEnv('PORT', '7812');
    const oldSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:00.000Z'),
        policy: {
          internalAppAccessTtlSeconds: 1,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
      }
    );
    const newSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:02.000Z'),
      }
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ appSessionCreated: true }), {
        headers: {
          'set-cookie': `${APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
        },
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = new NextRequest('http://127.0.0.1:7812/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
        ].join('; '),
        'x-forwarded-host': 'learn.tuturuuu.localhost',
        'x-forwarded-proto': 'https',
      },
    });

    const result = await refreshAppSessionForRequest(request, {
      now: new Date('2026-01-01T00:00:02.000Z'),
      targetApp: 'learn',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.refreshed).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('/api/auth/refresh-app-session', 'http://127.0.0.1:7812'),
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('lets expired registered app API requests proceed after refresh', async () => {
    const oldSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:00.000Z'),
        policy: {
          internalAppAccessTtlSeconds: 1,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
      }
    );
    const newSession = createAppSessionTokenPair(
      {
        targetApp: 'learn',
        userId: 'user-1',
      },
      {
        now: new Date('2026-01-01T00:00:02.000Z'),
      }
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ appSessionCreated: true }), {
          headers: {
            'set-cookie': `${APP_SESSION_COOKIE_NAME}=${newSession.access.token}; Path=/; HttpOnly`,
          },
          status: 200,
        })
      )
    );

    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: {
        now: new Date('2026-01-01T00:00:02.000Z'),
        targetApp: 'learn',
      },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/api/data', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${oldSession.access.token}`,
          `${APP_SESSION_REFRESH_COOKIE_NAME}=${oldSession.refresh.token}`,
        ].join('; '),
      },
    });

    const response = await authProxy(request);

    expect(response.status).not.toBe(401);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toContain(
      `${APP_SESSION_COOKIE_NAME}=ttr_app_`
    );
  });

  it('returns 401 for registered app API requests with invalid refresh credentials', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: 'nope' }, { status: 401 }))
    );
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: {
        now: new Date('2026-01-01T00:00:02.000Z'),
        targetApp: 'learn',
      },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/api/data', {
      headers: {
        cookie: `${APP_SESSION_REFRESH_COOKIE_NAME}=ttr_app_invalid`,
      },
    });

    const response = await authProxy(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Unauthorized' });
  });

  it('does not accept shared Supabase cookies for app-session proxies unless Supabase-first is enabled', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toContain(
      'https://tuturuuu.com/login?returnUrl='
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('enforces MFA for Supabase-first app proxies even when app-session MFA is disabled', async () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://nzamlzqfdwaaxdefwraj.supabase.co'
    );
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({
            data: { totp: [{ status: 'verified' }] },
          }),
        },
      },
    });
    mocks.updateSession.mockResolvedValueOnce({
      claims: {
        aal: 'aal1',
        email: 'user@tuturuuu.com',
        exp: 1_767_225_600,
        iat: 1_767_222_000,
        session_id: 'session-1',
        sub: 'user-1',
      },
      res: NextResponse.next(),
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://mail.tuturuuu.com'],
      appSession: { sessionMode: 'supabase-first', targetApp: 'mail' },
      mfa: { enabled: false },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://mail.tuturuuu.com/inbox', {
      headers: {
        cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=shared-session',
      },
    });

    const response = await authProxy(request);
    const location = response.headers.get('location') ?? '';

    expect(location).toContain('https://tuturuuu.com/login?returnUrl=');
    expect(location).toContain('mfa=totp');
    expect(response.headers.get('set-cookie')).toContain(
      `${APP_SESSION_COOKIE_NAME}=;`
    );
  });

  it('expires stale Supabase auth cookies on registered app responses', async () => {
    const { token } = createAppSessionToken({
      targetApp: 'learn',
      userId: 'user-1',
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: [
          `${APP_SESSION_COOKIE_NAME}=${token}`,
          'sb-test-auth-token=stale',
          'sb-test-auth-token.0=stale-chunk',
        ].join('; '),
      },
    });

    const response = await authProxy(request);
    const setCookie = response.headers.get('set-cookie') ?? '';

    expect(response.headers.get('location')).toBeNull();
    expect(setCookie).toContain('sb-test-auth-token=;');
    expect(setCookie).toContain('sb-test-auth-token.0=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('redirects registered app requests without an app-session cookie through web login', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard');

    const response = await authProxy(request);
    const location = response.headers.get('location');

    expect(location).toContain('https://tuturuuu.com/login?returnUrl=');
    expect(location).toContain(
      encodeURIComponent(
        'https://learn.tuturuuu.com/verify-token?nextUrl=%2Fdashboard'
      )
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('never reflects a client X-Forwarded-Host into the login return URL (SR-XFH-RETURN)', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://rewise.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });

    const cases: Array<[string, Record<string, string>]> = [
      // Hostile forwarded host and protocol on the real app host.
      [
        'https://rewise.tuturuuu.com/personal?view=week',
        { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' },
      ],
      // Hostile forwarded host from a Worker that passes it through.
      [
        'https://rewise.example.workers.dev/personal?view=week',
        { 'x-forwarded-host': 'evil.example' },
      ],
      // Hostile Host with no forwarded headers.
      ['https://evil.example/personal?view=week', {}],
    ];

    for (const [url, headers] of cases) {
      const response = await authProxy(new NextRequest(url, { headers }));
      const location = new URL(response.headers.get('location') ?? '');

      expect(response.status).toBe(307);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(`${location.origin}${location.pathname}`).toBe(
        'https://tuturuuu.com/login'
      );
      expect(location.searchParams.get('returnUrl')).toBe(
        'https://rewise.tuturuuu.com/verify-token?nextUrl=%2Fpersonal%3Fview%3Dweek'
      );
      expect(location.toString()).not.toContain('evil.example');
    }
  });

  it('omits the return URL instead of reflecting headers when no canonical origin is valid', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['not a url'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });

    const response = await authProxy(
      new NextRequest('https://evil.example/personal', {
        headers: { 'x-forwarded-host': 'evil.example' },
      })
    );

    expect(response.headers.get('location')).toBe('https://tuturuuu.com/login');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('marks the shared-session login redirect private and uncached', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://meet.tuturuuu.com'],
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });

    const response = await authProxy(
      new NextRequest('https://meet.tuturuuu.com/personal/meetings')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('location')).toContain(
      encodeURIComponent('https://meet.tuturuuu.com/verify-token?nextUrl=')
    );
  });

  it('preserves the central session cookie across localhost app ports', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['http://localhost:7809'],
      appSession: { targetApp: 'tasks' },
      skipApiRoutes: true,
      webAppUrl: 'http://localhost:7803',
    });
    const request = new NextRequest('http://localhost:7809/personal/tasks', {
      headers: {
        cookie: 'sb-test-auth-token=central-session',
      },
    });

    const response = await authProxy(request);
    const location = response.headers.get('location') ?? '';

    expect(location).toContain('http://localhost:7803/login?returnUrl=');
    expect(location).toContain(
      encodeURIComponent(
        'http://localhost:7809/verify-token?nextUrl=%2Fpersonal%2Ftasks'
      )
    );
    expect(response.headers.get('set-cookie') ?? '').not.toContain(
      'sb-test-auth-token=;'
    );
  });

  it('keeps Portless app requests under the Tuturuuu localhost namespace', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://tasks.tuturuuu.localhost'],
      appSession: { targetApp: 'tasks' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.localhost',
    });
    const request = new NextRequest(
      'https://tasks.tuturuuu.localhost/personal/tasks'
    );

    const response = await authProxy(request);
    const location = response.headers.get('location') ?? '';

    expect(location).toContain('https://tuturuuu.localhost/login?returnUrl=');
    expect(location).toContain(
      encodeURIComponent(
        'https://tasks.tuturuuu.localhost/verify-token?nextUrl=%2Fpersonal%2Ftasks'
      )
    );
    expect(location).not.toContain('http://localhost:7803');
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('builds registered app return URLs from forwarded public app hosts', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('http://0.0.0.0:7812/dashboard', {
      headers: {
        host: '0.0.0.0:7812',
        'x-forwarded-host': 'learn.tuturuuu.com',
        'x-forwarded-proto': 'https',
      },
    });

    const response = await authProxy(request);
    const location = response.headers.get('location') ?? '';

    expect(location).toContain('https://tuturuuu.com/login?returnUrl=');
    expect(location).toContain(
      encodeURIComponent(
        'https://learn.tuturuuu.com/verify-token?nextUrl=%2Fdashboard'
      )
    );
    expect(location).not.toContain('0.0.0.0:7812');
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('redirects registered app requests with a different target app session', async () => {
    const { token } = createAppSessionToken({
      targetApp: 'teach',
      userId: 'user-1',
    });
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: { targetApp: 'learn' },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: `${APP_SESSION_COOKIE_NAME}=${token}`,
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toContain(
      'https://tuturuuu.com/login?returnUrl='
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it('redirects registered app requests with an expired app-session cookie', async () => {
    const { token } = createAppSessionToken(
      {
        expiresInSeconds: 1,
        targetApp: 'learn',
        userId: 'user-1',
      },
      { now: new Date('2026-01-01T00:00:00.000Z') }
    );
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://learn.tuturuuu.com'],
      appSession: {
        now: new Date('2026-01-01T00:00:02.000Z'),
        targetApp: 'learn',
      },
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });
    const request = new NextRequest('https://learn.tuturuuu.com/dashboard', {
      headers: {
        cookie: `${APP_SESSION_COOKIE_NAME}=${token}`,
      },
    });

    const response = await authProxy(request);

    expect(response.headers.get('location')).toContain(
      'https://tuturuuu.com/login?returnUrl='
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });
});
