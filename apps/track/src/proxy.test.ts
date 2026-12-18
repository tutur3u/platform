import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';

const mocks = vi.hoisted(() => ({
  authProxy: vi.fn(),
  getCurrentUserDefaultWorkspace: vi.fn(),
  guardApiProxyRequest: vi.fn(async () => null),
  hasSupportedSupabaseAuthCookie: vi.fn(),
  isPersonalWorkspace: vi.fn(),
  resolveMountedSharedSession: vi.fn(),
  refreshAppSessionForRequest: vi.fn(async () => ({
    ok: true,
    response: NextResponse.next(),
  })),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (_req: NextRequest, response: NextResponse) =>
    response,
  getAppSessionClaimsFromRequest: () => null,
  hasSupportedSupabaseAuthCookie: () => mocks.hasSupportedSupabaseAuthCookie(),
  hasWebAppSessionTokenFromRequest: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tuturuuu/auth/proxy')>();
  return {
    ...actual,
    consumeVerifyTokenRequest: async () => null,
    createCentralizedAuthProxy: () => mocks.authProxy,
    createMountedAppAuth: (
      options: Parameters<typeof actual.createMountedAppAuth>[0]
    ) =>
      actual.createMountedAppAuth(options, {
        resolveMountedSharedSession: mocks.resolveMountedSharedSession,
        consumeMountedSharedSession: actual.consumeMountedSharedSession,
      }),
    getRequestHeadersWithResponseCookies: () => new Headers(),
    propagateAuthCookies: () => {},
    refreshAppSessionForRequest: mocks.refreshAppSessionForRequest,
  };
});
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: () => mocks.getCurrentUserDefaultWorkspace(),
  withForwardedInternalApiAuth: () => ({}),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: mocks.guardApiProxyRequest,
  hasAuthenticatedBearerToken: () => false,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: () => mocks.isPersonalWorkspace(),
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

/** Track mounted at `tuturuuu.com/track` (Next basePath). */
const mounted = (path: string) =>
  new NextRequest(`https://tuturuuu.com/track${path}`, {
    nextConfig: { basePath: '/track' },
  });

describe('Track proxy redirects under a basePath', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authProxy.mockResolvedValue(NextResponse.next());
    mocks.resolveMountedSharedSession.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(true);
    mocks.isPersonalWorkspace.mockResolvedValue(false);
  });

  it('keeps the root workspace normalization inside the base', async () => {
    const response = await proxy(
      mounted('/en/00000000-0000-0000-0000-000000000000/history?range=7d')
    );

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/en/internal/history?range=7d'
    );
  });

  it('keeps the personal workspace redirect inside the base', async () => {
    mocks.isPersonalWorkspace.mockResolvedValue(true);

    const response = await proxy(
      mounted('/11111111-1111-4111-8111-111111111111/history')
    );

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/personal/history'
    );
  });

  it('sends the app root to the default workspace inside the base', async () => {
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: 'workspace-1',
      personal: false,
    });

    const response = await proxy(mounted('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/workspace-1'
    );
  });

  it('falls back to the personal workspace inside the base', async () => {
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue(null);

    const response = await proxy(mounted('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/personal'
    );
  });

  // On the mount the Supabase cookie probe misses: the shared session the
  // mounted auth resolved is the only signal that the visitor is signed in.
  it.each([
    ['bare root', '/'],
    ['locale root', '/vi'],
  ])(
    'redirects the mounted %s when only the shared session is present',
    async (_, path) => {
      mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
      mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
        id: 'personal-id',
        personal: true,
      });

      const response = await proxy(mounted(path));

      expect(response.headers.get('location')).toBe(
        'https://tuturuuu.com/track/personal'
      );
    }
  );

  it('still redirects the mounted root when the default workspace lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.getCurrentUserDefaultWorkspace.mockRejectedValue(
      new Error('unreachable')
    );

    const response = await proxy(mounted('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/personal'
    );
  });

  it('keeps the internal workspace for a mounted root default', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: '00000000-0000-0000-0000-000000000000',
      personal: false,
    });

    const response = await proxy(mounted('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/track/internal'
    );
  });

  it('sends a signed-out mounted root to login, not a workspace', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);
    mocks.resolveMountedSharedSession.mockResolvedValue({
      error: 'App session refresh unavailable',
      ok: false,
    });

    const response = await proxy(mounted('/'));
    const login = new URL(response.headers.get('location') ?? '');

    expect(login.origin + login.pathname).toBe('https://tuturuuu.com/login');
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('leaves a signed-out subdomain root without a workspace redirect', async () => {
    mocks.hasSupportedSupabaseAuthCookie.mockReturnValue(false);

    const response = await proxy(
      new NextRequest('https://track.tuturuuu.com/')
    );

    expect(response.headers.get('location') ?? '').not.toContain('/personal');
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('uses the mounted callback when a protected request is signed out', async () => {
    mocks.resolveMountedSharedSession.mockResolvedValue({
      error: 'App session refresh unavailable',
      ok: false,
    });
    const response = await proxy(mounted('/personal/history?tag=a&tag=b'));
    const login = new URL(response.headers.get('location') ?? '');
    const callback = new URL(login.searchParams.get('returnUrl') ?? '');

    expect(login.origin + login.pathname).toBe('https://tuturuuu.com/login');
    expect(callback.origin + callback.pathname).toBe(
      'https://tuturuuu.com/track/verify-token'
    );
    expect(callback.searchParams.get('nextUrl')).toBe(
      '/personal/history?tag=a&tag=b'
    );
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('is unchanged at the subdomain root', async () => {
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue(null);

    const response = await proxy(
      new NextRequest('https://track.tuturuuu.com/')
    );

    expect(response.headers.get('location')).toBe(
      'https://track.tuturuuu.com/personal'
    );
  });

  it.each(['*', '*;q=0.5', 'vi-VN,*;q=0.1'])(
    'negotiates a locale for Accept-Language %s instead of failing',
    async (acceptLanguage) => {
      const response = await proxy(
        new NextRequest('https://track.tuturuuu.com/workspace-1/history', {
          headers: { 'accept-language': acceptLanguage },
        })
      );

      expect(response.status).toBeLessThan(500);
    }
  );
});

describe('Track proxy API admission', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['GET', '/api/build-info', false],
    ['HEAD', '/api/build-info', false],
    ['POST', '/api/build-info', true],
    ['GET', '/api/build-info/extra', true],
  ])(
    'build-info admission: %s %s refreshes=%s',
    async (method, path, refreshes) => {
      const request = new NextRequest(`https://track.tuturuuu.com${path}`, {
        method,
        headers: { authorization: 'Bearer x', cookie: 'sb-x=1' },
      });
      await proxy(request);

      expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledTimes(
        refreshes ? 1 : 0
      );
      expect(mocks.guardApiProxyRequest).toHaveBeenCalled();
      expect(request.headers.has('cookie')).toBe(refreshes);
      expect(request.headers.has('authorization')).toBe(refreshes);
    }
  );

  it('admits mounted GET /api/build-info without session refresh or ambient identity', async () => {
    const request = new NextRequest(
      'https://tuturuuu.com/track/api/build-info',
      {
        method: 'GET',
        headers: { authorization: 'Bearer x', cookie: 'sb-x=1' },
        nextConfig: { basePath: '/track' },
      }
    );
    await proxy(request);

    expect(mocks.resolveMountedSharedSession).not.toHaveBeenCalled();
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalled();
    expect(request.headers.has('cookie')).toBe(false);
    expect(request.headers.has('authorization')).toBe(false);
  });
});
