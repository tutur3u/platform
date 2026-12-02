import { resolveMeetGuestRateLimitActor } from '@tuturuuu/meet-core/features/call/lib/guest-rate-limit-actor';
import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { NextRequest, NextResponse } from 'next/server';
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuildInfoHandler } from '../../../packages/utils/src/build-info-route';
import { isLegacyMeetAiApi } from './lib/legacy-meet-ai-api';
import { proxy } from './proxy';

const mocks = vi.hoisted(() => {
  const authProxy = vi.fn();
  let centralizedAuthOptions: unknown;

  return {
    authProxy,
    getCentralizedAuthOptions: () => centralizedAuthOptions,
    clearSupabaseAuthCookies: vi.fn(
      (_request: NextRequest, response: NextResponse) => response
    ),
    consumeVerifyTokenRequest: vi.fn(),
    createCentralizedAuthProxy: vi.fn((options: unknown) => {
      centralizedAuthOptions = options;
      return authProxy;
    }),
    getAppSessionClaimsFromRequest: vi.fn(),
    getCurrentUserDefaultWorkspace: vi.fn(),
    getRequestHeadersWithResponseCookies: vi.fn(
      (request: NextRequest) => request.headers
    ),
    guardApiProxyRequest: vi.fn(),
    hasSupportedSupabaseAuthCookie: vi.fn(),
    hasWebAppSessionTokenFromRequest: vi.fn(),
    normalizeAuthRedirectPath: vi.fn(
      (_value: string | null | undefined, _origin: string, fallback: string) =>
        fallback
    ),
    propagateAuthCookies: vi.fn(),
    refreshAppSessionForRequest: vi.fn(),
    withForwardedInternalApiAuth: vi.fn((headers: Headers) => ({ headers })),
  };
});

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (
    ...args: Parameters<typeof mocks.clearSupabaseAuthCookies>
  ) => mocks.clearSupabaseAuthCookies(...args),
  getAppSessionClaimsFromRequest: (
    ...args: Parameters<typeof mocks.getAppSessionClaimsFromRequest>
  ) => mocks.getAppSessionClaimsFromRequest(...args),
  hasSupportedSupabaseAuthCookie: (
    ...args: Parameters<typeof mocks.hasSupportedSupabaseAuthCookie>
  ) => mocks.hasSupportedSupabaseAuthCookie(...args),
  hasWebAppSessionTokenFromRequest: (
    ...args: Parameters<typeof mocks.hasWebAppSessionTokenFromRequest>
  ) => mocks.hasWebAppSessionTokenFromRequest(...args),
}));

vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual<typeof import('@tuturuuu/auth/proxy')>(
    '@tuturuuu/auth/proxy'
  )),
  consumeVerifyTokenRequest: (
    ...args: Parameters<typeof mocks.consumeVerifyTokenRequest>
  ) => mocks.consumeVerifyTokenRequest(...args),
  createCentralizedAuthProxy: (
    ...args: Parameters<typeof mocks.createCentralizedAuthProxy>
  ) => mocks.createCentralizedAuthProxy(...args),
  getRequestHeadersWithResponseCookies: (
    ...args: Parameters<typeof mocks.getRequestHeadersWithResponseCookies>
  ) => mocks.getRequestHeadersWithResponseCookies(...args),
  normalizeAuthRedirectPath: (
    ...args: Parameters<typeof mocks.normalizeAuthRedirectPath>
  ) => mocks.normalizeAuthRedirectPath(...args),
  propagateAuthCookies: (
    ...args: Parameters<typeof mocks.propagateAuthCookies>
  ) => mocks.propagateAuthCookies(...args),
  refreshAppSessionForRequest: (
    ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
  ) => mocks.refreshAppSessionForRequest(...args),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: (
    ...args: Parameters<typeof mocks.getCurrentUserDefaultWorkspace>
  ) => mocks.getCurrentUserDefaultWorkspace(...args),
  withForwardedInternalApiAuth: (
    ...args: Parameters<typeof mocks.withForwardedInternalApiAuth>
  ) => mocks.withForwardedInternalApiAuth(...args),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

vi.mock('next-intl/routing', () => ({
  defineRouting: (config: unknown) => config,
}));

vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({
    Link: 'a',
    redirect: () => undefined,
    usePathname: () => '/',
    useRouter: () => ({}),
  }),
}));

vi.mock('@tuturuuu/meet-core/i18n/routing', () => ({
  supportedLocales: ['en', 'vi'],
  defaultLocale: 'en',
}));

describe('Meet proxy auth handoff', () => {
  beforeEach(() => {
    mocks.authProxy.mockClear();
    mocks.clearSupabaseAuthCookies.mockClear();
    mocks.consumeVerifyTokenRequest.mockClear();
    mocks.getAppSessionClaimsFromRequest.mockClear();
    mocks.getCurrentUserDefaultWorkspace.mockClear();
    mocks.getRequestHeadersWithResponseCookies.mockClear();
    mocks.guardApiProxyRequest.mockClear();
    mocks.hasSupportedSupabaseAuthCookie.mockClear();
    mocks.hasWebAppSessionTokenFromRequest.mockClear();
    mocks.normalizeAuthRedirectPath.mockClear();
    mocks.propagateAuthCookies.mockClear();
    mocks.refreshAppSessionForRequest.mockClear();
    mocks.withForwardedInternalApiAuth.mockClear();
    mocks.authProxy.mockResolvedValue(NextResponse.next());
    mocks.consumeVerifyTokenRequest.mockResolvedValue(null);
    mocks.getAppSessionClaimsFromRequest.mockReturnValue(null);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue(null);
    mocks.getRequestHeadersWithResponseCookies.mockImplementation(
      (request: NextRequest) => request.headers
    );
    mocks.guardApiProxyRequest.mockResolvedValue(null);
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(false);
    mocks.normalizeAuthRedirectPath.mockImplementation(
      (_value: string | null | undefined, _origin: string, fallback: string) =>
        fallback
    );
    mocks.withForwardedInternalApiAuth.mockImplementation(
      (headers: Headers) => ({ headers })
    );
  });

  it.each([503, 403])(
    'returns terminal auth %i before locale, workspace or invite handling',
    async (status) => {
      const terminal = NextResponse.json(
        { error: 'unavailable' },
        {
          status,
          headers: { 'cache-control': 'no-store' },
        }
      );
      mocks.authProxy.mockResolvedValue(terminal);
      const response = await proxy(
        new NextRequest('https://meet.tuturuuu.com/en/personal/meetings', {
          headers: { cookie: 'meet_pending_invite=/r/invite' },
        })
      );
      expect(response).toBe(terminal);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(response.headers.get('location')).toBeNull();
      expect(mocks.getAppSessionClaimsFromRequest).not.toHaveBeenCalled();
      expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
      expect(mocks.getRequestHeadersWithResponseCookies).not.toHaveBeenCalled();
    }
  );

  it('resumes a pending invite when authentication returns to the home page', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({ sub: 'user' });
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(true);
    const invite = '/r/pmfe4p67f-s4z33jjmr-vv1zmrer';
    const response = await proxy(
      new NextRequest('https://meet.tuturuuu.com/', {
        headers: { cookie: `meet_pending_invite=${invite}` },
      })
    );
    expect(response.headers.get('location')).toBe(
      `https://meet.tuturuuu.com${invite}`
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.cookies.get('meet_pending_invite')?.maxAge).toBe(0);
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('registers Meet auth public paths without making root public', () => {
    const options = mocks.getCentralizedAuthOptions() as
      | {
          appSession: { targetApp: string };
          excludeRootPath: boolean;
          isPublicPath?: (pathname: string) => boolean;
          publicPaths: string[];
        }
      | undefined;

    expect(options).toMatchObject({
      appSession: { targetApp: 'meet' },
      excludeRootPath: true,
      publicPaths: expect.arrayContaining([
        '/verify-token',
        '/en/verify-token',
        '/vi/verify-token',
        '/login',
        '/en/login',
        '/vi/login',
      ]),
    });
    expect(options?.isPublicPath?.('/0123456789abcdef0123456789abcdef')).toBe(
      true
    );
    expect(options?.isPublicPath?.('/r/pmfe4p67f-s4z33jjmr-vv1zmrer')).toBe(
      true
    );
    expect(options?.isPublicPath?.('/vi/r/pmfe4p67f-s4z33jjmr-vv1zmrer')).toBe(
      true
    );
    expect(
      options?.isPublicPath?.('/vi/r/pmfe4p67f-s4z33jjmr-vv1zmrer/preview')
    ).toBe(true);
    expect(options?.isPublicPath?.('/r/invalid/preview')).toBe(false);
    expect(
      options?.isPublicPath?.('/r/pmfe4p67f-s4z33jjmr-vv1zmrer/preview/private')
    ).toBe(false);
    expect(options?.isPublicPath?.('/r/invalid')).toBe(false);
    expect(options?.isPublicPath?.('/personal/plans')).toBe(false);
    expect(options?.isPublicPath?.('/personal/meetings')).toBe(false);
  });

  it('lets event links resolve their own access', () => {
    const options = mocks.getCentralizedAuthOptions() as
      | { isPublicPath?: (pathname: string) => boolean }
      | undefined;

    expect(options?.isPublicPath?.('/e/edufest-2026')).toBe(true);
    expect(options?.isPublicPath?.('/vi/e/edufest-2026')).toBe(true);
    expect(options?.isPublicPath?.('/e/EduFest')).toBe(false);
    expect(options?.isPublicPath?.('/e/edufest--2026')).toBe(false);
    expect(options?.isPublicPath?.('/e/edufest/private')).toBe(false);
    expect(options?.isPublicPath?.('/e')).toBe(false);
  });

  it('consumes verify-token requests before centralized auth redirects', async () => {
    const verifyResponse = NextResponse.redirect(
      'https://meet.tuturuuu.localhost/'
    );
    mocks.consumeVerifyTokenRequest.mockResolvedValueOnce(verifyResponse);
    const request = new NextRequest(
      'https://meet.tuturuuu.localhost/verify-token?token=copy-token&nextUrl=%2F'
    );

    const response = await proxy(request);

    expect(response).toBe(verifyResponse);
    expect(mocks.consumeVerifyTokenRequest).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({ locales: expect.any(Array) })
    );
    expect(mocks.authProxy).not.toHaveBeenCalled();
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  function verifiedRequest() {
    const [request] = mocks.consumeVerifyTokenRequest.mock.calls.at(-1) as [
      NextRequest,
    ];
    return request;
  }

  it('sends a verified root sign-in straight to personal meetings', async () => {
    const request = new NextRequest(
      'https://meet.tuturuuu.com/verify-token?token=copy-token&nextUrl=%2F',
      { headers: { cookie: 'session=abc' } }
    );

    await proxy(request);

    const verified = verifiedRequest();
    expect(verified).not.toBe(request);
    expect(verified.nextUrl.pathname).toBe('/verify-token');
    expect(verified.nextUrl.searchParams.get('token')).toBe('copy-token');
    expect(verified.nextUrl.searchParams.get('nextUrl')).toBe(
      '/personal/meetings'
    );
    expect(verified.headers.get('cookie')).toBe('session=abc');
    expect(verified.method).toBe('GET');
  });

  it('keeps the locale when a verified sign-in targets the locale root', async () => {
    mocks.normalizeAuthRedirectPath.mockImplementationOnce(
      (value: string | null | undefined) => value ?? '/'
    );
    await proxy(
      new NextRequest(
        'https://meet.tuturuuu.com/vi/verify-token?token=copy-token&nextUrl=%2Fvi'
      )
    );

    expect(verifiedRequest().nextUrl.searchParams.get('nextUrl')).toBe(
      '/vi/personal/meetings'
    );
  });

  it('treats a missing next target as the root', async () => {
    await proxy(
      new NextRequest('https://meet.tuturuuu.com/verify-token?token=copy-token')
    );

    expect(verifiedRequest().nextUrl.searchParams.get('nextUrl')).toBe(
      '/personal/meetings'
    );
  });

  it.each([
    [
      'a non-root target',
      'https://meet.tuturuuu.com/verify-token?token=copy-token&nextUrl=%2Fr%2Fabc',
      {},
    ],
    [
      'a pending room invite',
      'https://meet.tuturuuu.com/verify-token?token=copy-token&nextUrl=%2F',
      {
        cookie: `meet_pending_invite=${encodeURIComponent(
          `/r/${encodeRoomCode('00000000-0000-4000-8000-000000000001')}`
        )}`,
      },
    ],
  ])('leaves the verify target alone for %s', async (_case, url, headers) => {
    mocks.normalizeAuthRedirectPath.mockImplementationOnce(
      (value: string | null | undefined) => value ?? '/'
    );
    const request = new NextRequest(url, { headers });

    await proxy(request);

    expect(verifiedRequest()).toBe(request);
  });

  it('redirects authenticated root requests to personal workspace meetings', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({ sub: 'user-id' });
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(true);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: 'team-workspace',
      personal: false,
    });

    const request = new NextRequest('https://meet.tuturuuu.localhost/');
    const response = await proxy(request);

    expect(response.headers.get('Location')).toBe(
      'https://meet.tuturuuu.localhost/personal/meetings'
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
    expect(mocks.propagateAuthCookies).toHaveBeenCalled();
  });

  it('redirects Supabase-authenticated root requests to personal workspace meetings', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: 'team-workspace',
      personal: false,
    });

    const request = new NextRequest('https://meet.tuturuuu.localhost/');
    const response = await proxy(request);

    expect(response.headers.get('Location')).toBe(
      'https://meet.tuturuuu.localhost/personal/meetings'
    );
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('carries settings dialog deep-link params across the signed-in root redirect', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);

    const request = new NextRequest(
      'https://meet.tuturuuu.localhost/?settingsDialog=open&settingsTab=meet_defaults&ignored=1'
    );
    const response = await proxy(request);

    expect(response.headers.get('Location')).toBe(
      'https://meet.tuturuuu.localhost/personal/meetings?settingsDialog=open&settingsTab=meet_defaults'
    );
  });

  it('redirects authenticated login requests back to the normalized next path', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({ sub: 'user-id' });
    mocks.hasWebAppSessionTokenFromRequest.mockReturnValue(true);
    mocks.normalizeAuthRedirectPath.mockReturnValue('/personal/plans');

    const request = new NextRequest(
      'https://meet.tuturuuu.localhost/login?nextUrl=%2Fpersonal%2Fplans'
    );
    const response = await proxy(request);

    expect(response.headers.get('Location')).toBe(
      'https://meet.tuturuuu.localhost/personal/plans'
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.normalizeAuthRedirectPath).toHaveBeenCalledWith(
      '/personal/plans',
      'https://meet.tuturuuu.localhost',
      '/'
    );
  });
  it.each([
    ['/vi/workspace/team', '/vi/team/meetings'],
    ['/workspace/personal/plans', '/personal/plans'],
  ])(
    'avoids an extra workspace landing redirect for %s',
    async (path, target) => {
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.localhost${path}`)
      );
      expect(response.status).toBe(308);
      expect(response.headers.get('Location')).toBe(
        `https://meet.tuturuuu.localhost${target}`
      );
    }
  );
  it.each([
    '/workspace/team?source=sidebar-apps',
    '/workspace/team/meetings?source=sidebar-apps',
    '/vi/workspace/team/meetings?source=sidebar-apps',
    '/internal/meetings?source=sidebar-apps',
    '/vi/workspace/team?source=sidebar-apps',
    '/00000000-0000-0000-0000-000000000000?source=sidebar-apps',
  ])('opens Personal for implicit launcher context: %s', async (path) => {
    const response = await proxy(
      new NextRequest(`https://meet.tuturuuu.localhost${path}`)
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      `https://meet.tuturuuu.localhost${path.startsWith('/vi/') ? '/vi' : ''}/personal/meetings`
    );
  });

  it.each([
    '/internal/meetings',
    '/vi/internal/plans',
    '/r/room-code?source=sidebar-apps',
  ])(
    'preserves explicit workspace and meeting destinations: %s',
    async (path) => {
      mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.localhost${path}`)
      );
      expect(response.headers.get('Location')).toBeNull();
    }
  );

  const MEETING = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  it.each([
    ['signed out', false],
    ['signed in', true],
  ])(
    'opens the room lobby for a shared meeting link when %s',
    async (_case, signedIn) => {
      mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(signedIn);
      for (const [path, target] of [
        [`/ws-1/meetings/${MEETING}`, `/r/${encodeRoomCode(MEETING)}`],
        [`/vi/ws-1/meetings/${MEETING}/`, `/vi/r/${encodeRoomCode(MEETING)}`],
      ] as const) {
        const response = await proxy(
          new NextRequest(`https://meet.tuturuuu.localhost${path}?utm=x`)
        );
        expect(response.status).toBe(307);
        expect(response.headers.get('Location')).toBe(
          `https://meet.tuturuuu.localhost${target}`
        );
      }
      // The lobby route resolves access itself, so auth never runs first.
      expect(mocks.authProxy).not.toHaveBeenCalled();
    }
  );

  it('keeps in-app Details links on the details page', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.authProxy.mockResolvedValue(NextResponse.next());
    const response = await proxy(
      new NextRequest(
        `https://meet.tuturuuu.localhost/ws-1/meetings/${MEETING}?view=details`
      )
    );
    const location = response.headers.get('Location') ?? '';
    expect(location).not.toContain('/r/');
    // The details page keeps its session and workspace checks.
    expect(mocks.authProxy).toHaveBeenCalled();
  });

  it('leaves non-GET requests to a meeting URL alone', async () => {
    mocks.authProxy.mockResolvedValue(NextResponse.next());
    const response = await proxy(
      new NextRequest(
        `https://meet.tuturuuu.localhost/ws-1/meetings/${MEETING}`,
        {
          method: 'POST',
        }
      )
    );
    expect(response.headers.get('Location') ?? '').not.toContain('/r/');
  });

  it.each([
    ['standalone', 'https://meet.tuturuuu.localhost', undefined, 'build-1'],
    ['mounted', 'https://tuturuuu.com/meet', '/meet', 'build-1'],
    // An empty build id still marks a data request.
    ['standalone', 'https://meet.tuturuuu.localhost', undefined, ''],
    ['mounted', 'https://tuturuuu.com/meet', '/meet', ''],
  ])(
    'leaves %s data requests for a meeting URL on their own path (build "%s")',
    async (_case, origin, basePath, build) => {
      const response = await proxy(
        new NextRequest(
          `${origin}/_next/data/${build}/ws-1/meetings/${MEETING}.json`,
          basePath ? { nextConfig: { basePath } } : undefined
        )
      );
      expect(response.headers.get('Location') ?? '').not.toContain('/r/');
    }
  );

  it('refreshes the session for a signed-in mounted Details link', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });
    const response = await proxy(
      new NextRequest(
        `https://tuturuuu.com/meet/ws-1/meetings/${MEETING}?view=details`,
        { nextConfig: { basePath: '/meet' } }
      )
    );
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetApp: 'meet' })
    );
    expect(response.headers.get('Location')).toBeNull();
  });

  it('sends a signed-out mounted Details link to sign-in with the details view kept', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.normalizeAuthRedirectPath.mockImplementation(
      (value: string | null | undefined) => value ?? '/'
    );
    const response = await proxy(
      new NextRequest(
        `https://tuturuuu.com/meet/ws-1/meetings/${MEETING}?view=details`,
        { nextConfig: { basePath: '/meet' } }
      )
    );
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.pathname).toBe('/login');
    const verify = new URL(location.searchParams.get('returnUrl') ?? '');
    expect(verify.pathname).toBe('/meet/verify-token');
    expect(verify.searchParams.get('nextUrl')).toBe(
      `/ws-1/meetings/${MEETING}?view=details`
    );
  });

  it('keeps the app mount in the room redirect', async () => {
    const response = await proxy(
      new NextRequest(`https://tuturuuu.com/meet/ws-1/meetings/${MEETING}`, {
        nextConfig: { basePath: '/meet' },
      })
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      `https://tuturuuu.com/meet/r/${encodeRoomCode(MEETING)}`
    );
  });
});

// Exercise the actual public handler after the real proxy boundary admits it.
describe('Meet public build identity boundary', () => {
  beforeEach(() => {
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'Invalid app session',
    });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });
  it.each([undefined, 'ttr_app_session=synthetic-stale'])(
    'admits only public GET without refreshing absent/stale session %s',
    async (cookie) => {
      const response = await proxy(
        new NextRequest('https://meet.tuturuuu.com/api/build-info', {
          headers: cookie ? { cookie } : undefined,
        })
      );
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
      expect(mocks.guardApiProxyRequest.mock.calls[0]?.[1]).toMatchObject({
        sessionActorTargetApps: ['meet', 'web'],
        // Verified guests get their own budget through the signed cookie.
        resolveGuestActor: resolveMeetGuestRateLimitActor,
      });
      const identity = createBuildInfoHandler('meet')();
      expect(identity.status).toBe(200);
      expect(identity.headers.get('cache-control')).toBe('no-store, max-age=0');
      expect((await identity.json()).appName).toBe('meet');
    }
  );
  it.each([
    ['POST', '/api/build-info'],
    ['HEAD', '/api/build-info'],
    ['GET', '/api/build-info/'],
    ['GET', '/api/build-info-extra'],
    ['GET', '/api/build-info/private'],
    ['GET', '/api/meet-ai/private'],
  ])('retains session admission for %s %s', async (method, path) => {
    const response = await proxy(
      new NextRequest(`https://meet.tuturuuu.com${path}`, { method })
    );
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
  it.each([
    ['MFA_REQUIRED', 403],
    ['rate-limited', 429],
  ])(
    'preserves API guard denial %s on the public identity route',
    async (code, status) => {
      mocks.guardApiProxyRequest.mockResolvedValue(
        NextResponse.json({ code }, { status })
      );
      const response = await proxy(
        new NextRequest('https://meet.tuturuuu.com/api/build-info')
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ code });
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
    }
  );
  it('retains private API MFA failure instead of reaching the route', async () => {
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'MFA required',
    });
    const response = await proxy(
      new NextRequest('https://meet.tuturuuu.com/api/meet-ai/private')
    );
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('MFA_REQUIRED');
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
});

describe('Meet AI default-off: legacy web Meet AI routes', () => {
  beforeEach(() => {
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({ ok: true });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });
  it.each([
    ['POST', '/api/ai/meetings/transcription'],
    ['POST', '/api/ai/meetings/summary'],
    ['GET', '/api/ai/meetings'],
    ['POST', '/api/ai/meetings/'],
    ['POST', '/api/AI/Meetings/transcription'],
    ['POST', '/api/ai//meetings/transcription'],
    ['POST', '/api//ai/meetings/summary'],
    ['POST', '/api/ai/meetings%2Ftranscription'],
    ['POST', '/api/ai/%6Deetings/summary'],
  ])(
    'answers %s %s with 403 before session refresh or forwarding',
    async (method, path) => {
      expect(isLegacyMeetAiApi(path)).toBe(true);
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.com${path}`, { method })
      );
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-middleware-next')).toBeNull();
      expect((await response.json()).code).toBe(
        'MEET_AI_WORKSPACE_NOT_ENABLED'
      );
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    }
  );
  it.each([
    '/api/ai/meetingsx',
    '/api/ai/chat',
    '/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/token',
    '/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/public-info',
  ])(
    'keeps non-legacy API path %s on the normal admission path',
    async (path) => {
      expect(isLegacyMeetAiApi(path)).toBe(false);
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.com${path}`, { method: 'POST' })
      );
      expect(response.status).not.toBe(403);
      expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
    }
  );
});

describe('per-speaker outbox delivery admission', () => {
  const secret = 'disposable-outbox-test-secret';
  const sign = (payload: Record<string, unknown>) => {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${createHmac('sha256', secret).update(encoded).digest('base64url')}`;
  };
  const now = () => Math.floor(Date.now() / 1000);
  const valid = () =>
    sign({
      aud: 'meet-service',
      purpose: 'self-outbox',
      roomId: 'ws:meeting',
      exp: now() + 60,
    });
  const deliver = (
    token: string | null,
    path = '/api/meet-ai/self/outbox',
    method = 'POST'
  ) =>
    proxy(
      new NextRequest(`https://meet.tuturuuu.com${path}`, {
        method,
        headers: token ? { authorization: `Bearer ${token}` } : undefined,
      })
    );

  beforeEach(() => {
    process.env.MEET_REALTIME_TOKEN_SECRET = secret;
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'Invalid app session',
    });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });

  it('skips the session refresh only for a valid outbox credential', async () => {
    const response = await deliver(valid());
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
  });

  it.each([
    ['a missing credential', () => null, undefined, undefined],
    [
      'a wrong purpose',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'attendance-ledger',
          roomId: 'ws:meeting',
          exp: now() + 60,
        }),
      undefined,
      undefined,
    ],
    [
      'an expired credential',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'self-outbox',
          roomId: 'ws:meeting',
          exp: now() - 1,
        }),
      undefined,
      undefined,
    ],
    [
      'a credential living too long',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'self-outbox',
          roomId: 'ws:meeting',
          exp: now() + 3600,
        }),
      undefined,
      undefined,
    ],
    ['another path', valid, '/api/meet-ai/self/outbox/x', undefined],
    ['another method', valid, undefined, 'PUT'],
  ])('keeps session admission for %s', async (_label, token, path, method) => {
    const response = await deliver(token(), path, method);
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
});
