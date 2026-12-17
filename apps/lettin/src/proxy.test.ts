import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  routeStatus: vi.fn(),
  refresh: vi.fn(),
  mountedResolveSession: vi.fn(),
  mountedAuth: vi.fn(),
  stale: vi.fn(),
  webSession: vi.fn(),
  supabaseSession: vi.fn(),
  clearSupabase: vi.fn((_request: unknown, response: unknown) => response),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  APP_SESSION_COOKIE_NAME: 'app',
  APP_SESSION_REFRESH_COOKIE_NAME: 'refresh',
  WEB_APP_SESSION_COOKIE_NAME: 'web',
  WEB_APP_SESSION_REFRESH_COOKIE_NAME: 'web-refresh',
  clearSupabaseAuthCookies: mocks.clearSupabase,
  getAppSessionClaimsFromRequest: mocks.stale,
  hasSupportedSupabaseAuthCookie: mocks.supabaseSession,
  hasWebAppSessionTokenFromRequest: mocks.webSession,
  // Web owns the shared session cookie on this origin.
  shouldPreserveSupabaseAuthCookie: () => true,
}));
vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual('../../../packages/auth/src/proxy/redirect-path')),
  // Exercise the real failure response without loading the unused Supabase refresh stack.
  ...(await vi.importActual('../../../packages/auth/src/proxy/mfa-failure')),
  ...(await vi.importActual(
    '../../../packages/auth/src/proxy/response-cookies'
  )),
  createMountedAppAuth: () => ({
    isMounted: (request: NextRequest) =>
      request.nextUrl.origin === 'https://tuturuuu.com' &&
      request.nextUrl.basePath === '/lettin',
    resolveSession: mocks.mountedResolveSession,
    auth: mocks.mountedAuth,
  }),
  refreshAppSessionForRequest: mocks.refresh,
  consumeVerifyTokenRequest: async () => null,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: async () => null,
}));
vi.mock('@tuturuuu/utils/shared-cookie', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/utils/shared-cookie')>()),
  getTuturuuuSharedCookieOptions: (options: unknown) => options,
}));

vi.mock('./workspace-route-status', () => ({
  getWorkspaceRouteStatus: mocks.routeStatus,
}));

import { proxy } from './proxy';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.routeStatus.mockResolvedValue(null);
  mocks.stale.mockReturnValue({ sub: 'stale-user' });
  mocks.webSession.mockReturnValue(true);
  mocks.supabaseSession.mockReturnValue(true);
});
it('rejects stale page claims when shared identity requires MFA', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'MFA required' });
  const response = await proxy(
    new NextRequest('https://lettin.tuturuuu.com/workspace/worlds/world')
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: 'MFA_REQUIRED',
    error: 'MFA verification required',
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(mocks.stale).not.toHaveBeenCalled();
});
it('admits a successfully refreshed shared session', async () => {
  mocks.refresh.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified-user' },
    response: NextResponse.next(),
  });
  expect(
    (await proxy(new NextRequest('https://lettin.tuturuuu.com/workspace')))
      .status
  ).toBe(200);
});
it('denies protected API access when MFA is required', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'MFA required' });
  expect(
    (
      await proxy(
        new NextRequest(
          'https://lettin.tuturuuu.com/api/v1/workspaces/id/lettin'
        )
      )
    ).status
  ).toBe(403);
});

it('allows anonymous space discovery without refreshing a protected session', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'MFA required' });
  const response = await proxy(
    new NextRequest('https://lettin.tuturuuu.com/spaces')
  );
  expect(response.status).toBe(200);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('keeps workspace creative spaces protected', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'MFA required' });
  const response = await proxy(
    new NextRequest('https://lettin.tuturuuu.com/workspace/spaces/art')
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: 'MFA_REQUIRED',
    error: 'MFA verification required',
  });
  expect(response.headers.get('location')).toBeNull();
  expect(mocks.refresh).toHaveBeenCalled();
});

it.each([false, true])(
  'requires a shared browser session marker even with verified app claims (present=%s)',
  async (present) => {
    mocks.webSession.mockReturnValue(present);
    mocks.supabaseSession.mockReturnValue(false);
    mocks.refresh.mockResolvedValue({
      ok: true,
      claims: { sub: 'verified-user' },
      response: NextResponse.next(),
    });
    const response = await proxy(
      new NextRequest('https://lettin.tuturuuu.com/workspace/wiki')
    );
    expect(response.status).toBe(present ? 200 : 307);
    if (!present) {
      expect(new URL(response.headers.get('location')!).pathname).toBe(
        '/login'
      );
    }
    expect(mocks.refresh).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        requireWebAppSession: true,
        targetApp: 'lettin',
      })
    );
  }
);

it('resolves exact login requests as HTTP redirects before locale rendering', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'Missing app session' });
  const response = await proxy(
    new NextRequest('https://lettin.tuturuuu.com/login')
  );
  expect(response.status).toBe(307);
  expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  expect(await response.text()).toBe('');
});

it.each(['en', 'vi'])(
  'keeps the canonical %s login redirect before auth resolution',
  async (locale) => {
    const response = await proxy(
      new NextRequest(
        `https://lettin.tuturuuu.com/${locale}/login?next=/workspace/wiki&refresh=1`
      )
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://lettin.tuturuuu.com/login?next=/workspace/wiki&refresh=1'
    );
    expect(response.cookies.get('NEXT_LOCALE')?.value).toBe(locale);
    expect(mocks.refresh).not.toHaveBeenCalled();
  }
);

it('preserves pre-stream workspace status and refreshed auth headers', async () => {
  const headers = new Headers({ cookie: 'verified=1' });
  mocks.refresh.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified' },
    requestHeaders: headers,
    response: NextResponse.next(),
  });
  mocks.routeStatus.mockResolvedValue(
    NextResponse.redirect('https://lettin.tuturuuu.com/dashboard')
  );
  const request = new NextRequest('https://lettin.tuturuuu.com/unjoined/wiki');
  expect((await proxy(request)).status).toBe(307);
  expect(mocks.routeStatus).toHaveBeenCalledWith(
    request,
    '/unjoined/wiki',
    headers,
    'en'
  );
});

it('tags the actual canonical-locale no-op branch for a synthetic internal-path mismatch', async () => {
  for (const [key, value] of Object.entries({
    TUTURUUU_LETTIN_PROFILE_DIAGNOSTICS: '1',
    NODE_ENV: 'development',
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_RUN_ID: '123',
    GITHUB_SHA: 'a'.repeat(40),
  }))
    vi.stubEnv(key, value);
  const path = '/00000000-0000-0000-0000-000000000000/profile';
  const origin = 'http://127.0.0.1:7833';
  const request = new NextRequest(`${origin}${path}`);
  // This synthetic mismatch models an internal locale rewrite; runtime must
  // establish whether this branch actually receives that request shape.
  Object.defineProperty(request, 'nextUrl', {
    value: new NextRequest(`${origin}/en${path}`).nextUrl,
  });
  try {
    const response = await proxy(request);
    expect(response.status).toBe(307);
    // NextRequest normalizes the input loopback host; compare its effective URL.
    expect(new URL(request.url).origin).toBe('http://localhost:7833');
    expect(response.headers.get('location')).toBe(request.url);
    expect(new URL(response.headers.get('location')!).pathname).toBe(path);
    expect(response.headers.get('x-lettin-profile-proxy')).toBe(
      'canonical-locale|unprefixed|en|different'
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['en', 'vi'])(
  'canonicalizes an explicitly %s-prefixed profile and retains its locale',
  async (locale) => {
    const path = '/00000000-0000-0000-0000-000000000000/profile';
    const response = await proxy(
      new NextRequest(
        `https://lettin.tuturuuu.com/${locale}${path}?tab=preferences`
      )
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `https://lettin.tuturuuu.com${path}?tab=preferences`
    );
    expect(response.cookies.get('NEXT_LOCALE')?.value).toBe(locale);
    expect(mocks.refresh).not.toHaveBeenCalled();
  }
);

it('authenticates the original unprefixed profile and rewrites it through real next-intl without a redirect', async () => {
  const path = '/00000000-0000-0000-0000-000000000000/profile';
  mocks.refresh.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified-user' },
    response: NextResponse.next(),
  });
  const request = new NextRequest(
    `https://lettin.tuturuuu.com${path}?tab=preferences`
  );
  const response = await proxy(request);
  expect(response.status).toBe(200);
  expect(response.headers.get('location')).toBeNull();
  const rewritten = new URL(response.headers.get('x-middleware-rewrite')!);
  expect(rewritten.pathname).toBe(`/en${path}`);
  expect(rewritten.searchParams.get('tab')).toBe('preferences');
  expect(mocks.refresh).toHaveBeenCalledWith(
    request,
    expect.objectContaining({ requireWebAppSession: true, targetApp: 'lettin' })
  );
  expect(mocks.routeStatus).toHaveBeenCalledWith(
    request,
    path,
    request.headers,
    'en'
  );
});

it('keeps MFA enforcement on an original unprefixed profile', async () => {
  const path = '/00000000-0000-0000-0000-000000000000/profile';
  mocks.refresh.mockResolvedValue({ ok: false, error: 'MFA required' });
  const response = await proxy(
    new NextRequest(`https://lettin.tuturuuu.com${path}`)
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: 'MFA_REQUIRED',
    error: 'MFA verification required',
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  expect(mocks.stale).not.toHaveBeenCalled();
  expect(mocks.routeStatus).not.toHaveBeenCalled();
});

it('keeps the shared browser session requirement on an original unprefixed profile', async () => {
  const path = '/00000000-0000-0000-0000-000000000000/profile';
  mocks.webSession.mockReturnValue(false);
  mocks.supabaseSession.mockReturnValue(false);
  mocks.refresh.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified-user' },
    response: NextResponse.next(),
  });
  const response = await proxy(
    new NextRequest(`https://lettin.tuturuuu.com${path}`)
  );
  const location = new URL(response.headers.get('location')!);
  expect(response.status).toBe(307);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('next')).toBe(path);
  expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  expect(mocks.refresh).toHaveBeenCalled();
  expect(mocks.routeStatus).not.toHaveBeenCalled();
});

it.each(['GET', 'HEAD'] as const)(
  'admits anonymous %s /api/build-info without refreshing app session and strips credentials',
  async (method) => {
    const request = new NextRequest(
      'https://lettin.tuturuuu.com/api/build-info',
      {
        method,
        headers: {
          authorization: 'Bearer secret',
          cookie: 'tuturuuu_app_session=stale; sb-auth-token=secret',
        },
      }
    );
    const response = await proxy(request);
    expect(response.status).toBe(200);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(
      response.headers.get('x-middleware-request-authorization')
    ).toBeNull();
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
  }
);

it('still requires auth for POST /api/build-info', async () => {
  mocks.refresh.mockResolvedValue({ ok: false, error: 'Missing app session' });
  const response = await proxy(
    new NextRequest('https://lettin.tuturuuu.com/api/build-info', {
      method: 'POST',
    })
  );
  expect(response.status).toBe(401);
  expect(mocks.refresh).toHaveBeenCalled();
});

it.each([
  '/api/auth/refresh-app-session',
  '/api/auth/verify-app-token',
  '/api/auth/logout',
])(
  'refuses mounted session endpoint %s with 409 and no cookies',
  async (path) => {
    const response = await proxy(
      new NextRequest(`https://tuturuuu.com/lettin${path}`, {
        method: 'POST',
        nextConfig: { basePath: '/lettin' },
      })
    );
    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(mocks.clearSupabase).not.toHaveBeenCalled();
  }
);

it('preserves /lettin basePath on mounted canonical locale redirects without clearing Supabase cookies', async () => {
  const response = await proxy(
    new NextRequest('https://tuturuuu.com/lettin/vi/worlds', {
      nextConfig: { basePath: '/lettin' },
    })
  );
  expect(response.status).toBe(307);
  expect(response.headers.get('location')).toBe(
    'https://tuturuuu.com/lettin/worlds'
  );
  expect(response.cookies.get('NEXT_LOCALE')?.value).toBe('vi');
  expect(mocks.clearSupabase).not.toHaveBeenCalled();
});

it('uses mounted shared-session auth on protected /lettin pages keeping rotated provider cookies and dropping deletions', async () => {
  const verifiedHeaders = new Headers({
    cookie: 'sb-proj-auth-token=old',
    'x-verified-mounted': '1',
  });
  const authResponse = NextResponse.next({
    request: { headers: verifiedHeaders },
  });
  authResponse.headers.append(
    'set-cookie',
    'sb-proj-auth-token=rotated; Path=/; HttpOnly; Max-Age=3600'
  );
  authResponse.headers.append(
    'set-cookie',
    'sb-stale-auth-token=; Path=/; Max-Age=0'
  );
  mocks.mountedAuth.mockResolvedValue(authResponse);
  const request = new NextRequest(
    'https://tuturuuu.com/lettin/workspace/wiki',
    {
      headers: { cookie: 'sb-proj-auth-token=old' },
      nextConfig: { basePath: '/lettin' },
    }
  );
  const response = await proxy(request);
  expect(response.status).toBe(200);
  expect(mocks.mountedAuth).toHaveBeenCalledWith(request);
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.clearSupabase).not.toHaveBeenCalled();
  const setCookies = response.headers.getSetCookie();
  expect(
    setCookies.some((cookie) => cookie.includes('sb-proj-auth-token=rotated'))
  ).toBe(true);
  expect(
    setCookies.some((cookie) => cookie.includes('sb-stale-auth-token'))
  ).toBe(false);
  expect(response.headers.get('x-middleware-request-x-verified-mounted')).toBe(
    '1'
  );
  expect(response.headers.get('x-middleware-request-cookie')).toContain(
    'sb-proj-auth-token=rotated'
  );
});

it.each(['Shared session unavailable', 'App signed out'])(
  'returns 401 without clearing Web Supabase cookies when mounted API auth fails (%s)',
  async (error) => {
    const failed = NextResponse.next();
    failed.headers.append(
      'set-cookie',
      'sb-proj-auth-token=; Path=/; Max-Age=0'
    );
    mocks.mountedResolveSession.mockResolvedValue({
      ok: false,
      error,
      response: failed,
    });
    const response = await proxy(
      new NextRequest(
        'https://tuturuuu.com/lettin/api/v1/workspaces/ws/lettin',
        {
          headers: { cookie: 'sb-proj-auth-token=live' },
          nextConfig: { basePath: '/lettin' },
        }
      )
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(mocks.clearSupabase).not.toHaveBeenCalled();
  }
);

it('propagates rotated provider cookies and drops unrelated deletions on mounted API success', async () => {
  const sessionResponse = NextResponse.next();
  sessionResponse.headers.append(
    'set-cookie',
    'sb-proj-auth-token=rotated; Path=/; HttpOnly; Max-Age=3600'
  );
  sessionResponse.headers.append(
    'set-cookie',
    'sb-unrelated-auth-token=; Path=/; Max-Age=0'
  );
  mocks.mountedResolveSession.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified-user' },
    response: sessionResponse,
  });
  const response = await proxy(
    new NextRequest('https://tuturuuu.com/lettin/api/v1/workspaces/ws/lettin', {
      headers: { cookie: 'sb-proj-auth-token=old' },
      nextConfig: { basePath: '/lettin' },
    })
  );
  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie()).toEqual([
    'sb-proj-auth-token=rotated; Path=/; HttpOnly; Max-Age=3600',
  ]);
  expect(mocks.clearSupabase).not.toHaveBeenCalled();
});

it.each([
  '/api/v1/wiki/share/exchange',
  '/api/v1/wiki/share/exchange/',
  '/api/v1/wiki/share/%65xchange',
  '/api/v1/wiki/share//exchange',
])(
  'refuses %s locally with 404 so public wiki token exchange stays on Web',
  async (path) => {
    const response = await proxy(
      new NextRequest(`https://lettin.tuturuuu.com${path}`, {
        method: 'POST',
      })
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.refresh).not.toHaveBeenCalled();
  }
);
