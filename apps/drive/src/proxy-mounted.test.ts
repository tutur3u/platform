import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authProxy: vi.fn(),
  consumeVerifyTokenRequest: vi.fn(),
  getCurrentUserDefaultWorkspace: vi.fn(),
  guardApiProxyRequest: vi.fn(),
  hasSupabaseCookie: vi.fn(),
  mountedAuth: vi.fn(),
  refreshAppSessionForRequest: vi.fn(),
  resolveSession: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', async (actual) => ({
  ...(await actual<typeof import('@tuturuuu/auth/app-session')>()),
  clearSupabaseAuthCookies: (_request: NextRequest, response: NextResponse) =>
    response,
  getAppSessionClaimsFromRequest: () => null,
  hasSupportedSupabaseAuthCookie: () => mocks.hasSupabaseCookie(),
  hasWebAppSessionTokenFromRequest: () => false,
}));

vi.mock('@tuturuuu/auth/proxy', async (actual) => ({
  ...(await actual<typeof import('@tuturuuu/auth/proxy')>()),
  consumeVerifyTokenRequest: (
    ...args: Parameters<typeof mocks.consumeVerifyTokenRequest>
  ) => mocks.consumeVerifyTokenRequest(...args),
  createCentralizedAuthProxy: () => mocks.authProxy,
  createMountedAppAuth: () => ({
    isMounted: (req: NextRequest) =>
      req.nextUrl.origin === 'https://tuturuuu.com' &&
      Boolean(req.nextUrl.basePath),
    auth: mocks.mountedAuth,
    resolveSession: mocks.resolveSession,
  }),
  getRequestHeadersWithResponseCookies: () => new Headers(),
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: (
    ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
  ) => mocks.refreshAppSessionForRequest(...args),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: (
    ...args: Parameters<typeof mocks.getCurrentUserDefaultWorkspace>
  ) => mocks.getCurrentUserDefaultWorkspace(...args),
  withForwardedInternalApiAuth: () => ({}),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
  hasAuthenticatedBearerToken: () => false,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: vi.fn(),
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

import { proxy } from './proxy';

const based = (path: string, init?: { headers?: HeadersInit }) =>
  new NextRequest(`https://tuturuuu.com/drive${path}`, {
    ...init,
    nextConfig: { basePath: '/drive' },
  });

describe('Drive proxy on the tuturuuu.com/drive mount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hasSupabaseCookie.mockReturnValue(true);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: 'personal-id',
      personal: true,
    });
    mocks.authProxy.mockReturnValue(NextResponse.next());
    mocks.consumeVerifyTokenRequest.mockResolvedValue(null);
    mocks.guardApiProxyRequest.mockResolvedValue(null);
    mocks.mountedAuth.mockResolvedValue(NextResponse.next());
    mocks.resolveSession.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });
  });

  it('authenticates pages with the shared session, never a Drive refresh', async () => {
    await proxy(based('/en/personal/drive'));

    expect(mocks.mountedAuth).toHaveBeenCalledOnce();
    expect(mocks.authProxy).not.toHaveBeenCalled();
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  it.each(['/login', '/vi/login'])(
    'hands %s on the mount to Web login through the mounted session',
    async (path) => {
      mocks.mountedAuth.mockResolvedValueOnce(
        NextResponse.redirect('https://tuturuuu.com/login')
      );

      const response = await proxy(based(`${path}?next=%2F`));

      expect(mocks.mountedAuth).toHaveBeenCalledOnce();
      expect(mocks.authProxy).not.toHaveBeenCalled();
      expect(mocks.consumeVerifyTokenRequest).not.toHaveBeenCalled();
      expect(response.headers.get('location')).toBe(
        'https://tuturuuu.com/login'
      );
    }
  );

  it('hands verify-token to the mounted session, not the token exchange', async () => {
    mocks.mountedAuth.mockResolvedValueOnce(
      NextResponse.redirect('https://tuturuuu.com/drive/en/personal/drive')
    );

    const response = await proxy(based('/verify-token?nextUrl=%2F'));

    expect(mocks.consumeVerifyTokenRequest).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/drive/en/personal/drive'
    );
  });

  it('reads API sessions from the shared session without refreshing', async () => {
    await proxy(
      based('/api/v1/drive', {
        headers: { cookie: 'sb-test-auth-token=shared' },
      })
    );

    expect(mocks.resolveSession).toHaveBeenCalledOnce();
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  it('rejects a mounted API request whose shared session expired', async () => {
    mocks.resolveSession.mockResolvedValueOnce({
      ok: false,
      error: 'Shared session unavailable',
    });

    const response = await proxy(based('/api/v1/drive'));

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });

  it('keeps the subdomain on the Drive app-session refresh', async () => {
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });

    await proxy(
      new NextRequest('https://drive.tuturuuu.com/api/v1/drive', {
        headers: { cookie: 'sb-test-auth-token=shared' },
      })
    );

    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.resolveSession).not.toHaveBeenCalled();
  });
});

describe('Drive proxy signed-in root redirect', () => {
  const uuid = '3f1e4c9a-2b7d-4e58-9a61-0c8d5b2f7e14';
  const root = '00000000-0000-0000-0000-000000000000';
  const legacy = (path: string) =>
    new NextRequest(`https://drive.tuturuuu.com${path}`);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.hasSupabaseCookie.mockReturnValue(true);
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValue({
      id: 'personal-id',
      personal: true,
    });
    mocks.authProxy.mockReturnValue(NextResponse.next());
    mocks.consumeVerifyTokenRequest.mockResolvedValue(null);
    mocks.mountedAuth.mockResolvedValue(NextResponse.next());
  });

  it('sends the bare root on the apex mount to the personal workspace', async () => {
    const response = await proxy(based('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/drive/personal'
    );
  });

  it('sends the bare root on the legacy host to the personal workspace', async () => {
    const response = await proxy(legacy('/'));

    expect(response.headers.get('location')).toBe(
      'https://drive.tuturuuu.com/personal'
    );
  });

  it.each([
    ['apex mount', based('/en'), 'https://tuturuuu.com/drive/personal'],
    ['legacy host', legacy('/vi'), 'https://drive.tuturuuu.com/personal'],
  ])(
    'sends the locale root on the %s to the personal workspace',
    async (_, request, location) => {
      const response = await proxy(request);

      expect(response.headers.get('location')).toBe(location);
    }
  );

  it.each([
    [
      'rejects',
      () =>
        mocks.getCurrentUserDefaultWorkspace.mockRejectedValue(
          new Error('unreachable')
        ),
    ],
    [
      'has no default',
      () => mocks.getCurrentUserDefaultWorkspace.mockResolvedValue(null),
    ],
  ])(
    'still redirects to personal when the default workspace lookup %s',
    async (_, arrange) => {
      arrange();

      const response = await proxy(based('/'));

      expect(response.headers.get('location')).toBe(
        'https://tuturuuu.com/drive/personal'
      );
    }
  );

  it('redirects the mounted root even when the Drive cookie probe misses', async () => {
    mocks.hasSupabaseCookie.mockReturnValue(false);

    const response = await proxy(based('/'));

    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/drive/personal'
    );
  });

  it('keeps a non-personal default workspace and the internal workspace', async () => {
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValueOnce({
      id: uuid,
      personal: false,
    });
    const workspace = await proxy(based('/'));
    mocks.getCurrentUserDefaultWorkspace.mockResolvedValueOnce({
      id: root,
      personal: false,
    });
    const internal = await proxy(based('/'));

    expect(workspace.headers.get('location')).toBe(
      `https://tuturuuu.com/drive/${uuid}`
    );
    expect(internal.headers.get('location')).toBe(
      'https://tuturuuu.com/drive/internal'
    );
  });

  it('leaves signed-out visitors on the login redirect', async () => {
    mocks.mountedAuth.mockResolvedValueOnce(
      NextResponse.redirect('https://tuturuuu.com/login')
    );

    const response = await proxy(based('/'));

    expect(response.headers.get('location')).toBe('https://tuturuuu.com/login');
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it.each([
    ['/personal/drive'],
    ['/internal'],
    [`/${uuid}/drive`],
    ['/en/personal'],
  ])('does not redirect the workspace path %s', async (path) => {
    const response = await proxy(based(path));

    expect(response.headers.get('location')).toBeNull();
    expect(mocks.getCurrentUserDefaultWorkspace).not.toHaveBeenCalled();
  });
});
