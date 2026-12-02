import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
