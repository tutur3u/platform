import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_COOKIE_HEADER } from './required-mfa-proxy-fixture';

const mocks = vi.hoisted(() => ({
  authProxy: vi.fn(),
  createCentralizedAuthProxy: vi.fn(),
  verifyCliAccessToken: vi.fn(),
  guardApiProxyRequest: vi.fn(),
  hasSupabaseSessionCookie: vi.fn(),
  isTrustedProxyBypassRequest: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  getMalformedSupabaseAuthCookieNames: vi.fn(),
  extractIPFromRequest: vi.fn(),
  isIPBlockedEdge: vi.fn(),
  recordMalformedAuthCookieEdge: vi.fn(),
  recordSuspiciousApiRequestEdge: vi.fn(),
  isPersonalWorkspace: vi.fn(),
  isWorkspaceUuidLiteral: vi.fn((value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value
    )
  ),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
  getUserDefaultWorkspace: vi.fn(),
  hasPendingWorkspaceInvitations: vi.fn(),
  listPendingWorkspaceInvitations: vi.fn(),
  isExactTuturuuuDotComEmail: vi.fn(),
}));
vi.mock('@/lib/api-cost-guard', () => ({
  guardApiCost: vi.fn().mockResolvedValue(null),
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  createCentralizedAuthProxy: (
    ...args: Parameters<typeof mocks.createCentralizedAuthProxy>
  ) => mocks.createCentralizedAuthProxy(...args),
  propagateAuthCookies: vi.fn(),
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: (
    ...args: Parameters<typeof mocks.verifyCliAccessToken>
  ) => mocks.verifyCliAccessToken(...args),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
  hasSupabaseSessionCookie: (
    ...args: Parameters<typeof mocks.hasSupabaseSessionCookie>
  ) => mocks.hasSupabaseSessionCookie(...args),
  isTrustedProxyBypassForRequest: (req: NextRequest) =>
    mocks.isTrustedProxyBypassRequest(req.nextUrl.pathname, req.headers),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
  createClient: mocks.createClient,
}));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  getMalformedSupabaseAuthCookieNames: (
    ...args: Parameters<typeof mocks.getMalformedSupabaseAuthCookieNames>
  ) => mocks.getMalformedSupabaseAuthCookieNames(...args),
}));

vi.mock('@tuturuuu/utils/abuse-protection/edge', () => ({
  extractIPFromRequest: (
    ...args: Parameters<typeof mocks.extractIPFromRequest>
  ) => mocks.extractIPFromRequest(...args),
  isIPBlockedEdge: (...args: Parameters<typeof mocks.isIPBlockedEdge>) =>
    mocks.isIPBlockedEdge(...args),
  recordMalformedAuthCookieEdge: (
    ...args: Parameters<typeof mocks.recordMalformedAuthCookieEdge>
  ) => mocks.recordMalformedAuthCookieEdge(...args),
  recordSuspiciousApiRequestEdge: (
    ...args: Parameters<typeof mocks.recordSuspiciousApiRequestEdge>
  ) => mocks.recordSuspiciousApiRequestEdge(...args),
  blockIPEdge: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (
    ...args: Parameters<typeof mocks.isWorkspaceUuidLiteral>
  ) => mocks.isWorkspaceUuidLiteral(...args),
  isPersonalWorkspace: (
    ...args: Parameters<typeof mocks.isPersonalWorkspace>
  ) => mocks.isPersonalWorkspace(...args),
  normalizeWorkspaceId: (
    ...args: Parameters<typeof mocks.normalizeWorkspaceId>
  ) => mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof mocks.verifyWorkspaceMembershipType>
  ) => mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@tuturuuu/utils/user-helper', () => ({
  getUserDefaultWorkspace: (
    ...args: Parameters<typeof mocks.getUserDefaultWorkspace>
  ) => mocks.getUserDefaultWorkspace(...args),
}));

vi.mock('../lib/workspace-invitations/status', () => ({
  hasPendingWorkspaceInvitations: (
    ...args: Parameters<typeof mocks.hasPendingWorkspaceInvitations>
  ) => mocks.hasPendingWorkspaceInvitations(...args),
  listPendingWorkspaceInvitations: (
    ...args: Parameters<typeof mocks.listPendingWorkspaceInvitations>
  ) => mocks.listPendingWorkspaceInvitations(...args),
}));

vi.mock('@tuturuuu/utils/email/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/utils/email/client')>()),
  isExactTuturuuuDotComEmail: (
    ...args: Parameters<typeof mocks.isExactTuturuuuDotComEmail>
  ) => mocks.isExactTuturuuuDotComEmail(...args),
}));

describe('web proxy Mira address', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date());
    vi.resetModules();
    vi.clearAllMocks();
    mocks.authProxy.mockResolvedValue(NextResponse.next());
    mocks.createCentralizedAuthProxy.mockReturnValue(mocks.authProxy);
    mocks.guardApiProxyRequest.mockResolvedValue(null);
    mocks.hasSupabaseSessionCookie.mockImplementation((req: NextRequest) => {
      return req.cookies
        .getAll()
        .some(
          (cookie) =>
            cookie.name.startsWith('sb-') && cookie.name.includes('auth-token')
        );
    });
    mocks.createAdminClient.mockRejectedValue(new Error('not configured'));
    mocks.createClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    });
    mocks.getMalformedSupabaseAuthCookieNames.mockReturnValue([]);
    mocks.extractIPFromRequest.mockReturnValue('203.0.113.10');
    mocks.isIPBlockedEdge.mockResolvedValue(null);
    mocks.recordMalformedAuthCookieEdge.mockResolvedValue(null);
    mocks.recordSuspiciousApiRequestEdge.mockResolvedValue(null);
    mocks.isTrustedProxyBypassRequest.mockReturnValue(false);
    mocks.verifyCliAccessToken.mockReturnValue({
      error: 'invalid token',
      ok: false,
    });
    mocks.isExactTuturuuuDotComEmail.mockReturnValue(false);
    mocks.isPersonalWorkspace.mockResolvedValue(false);
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) => wsId);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.getUserDefaultWorkspace.mockResolvedValue(null);
    mocks.hasPendingWorkspaceInvitations.mockResolvedValue(false);
    mocks.listPendingWorkspaceInvitations.mockResolvedValue([]);
  });

  function createSessionRequest(url: string) {
    return new NextRequest(url, {
      headers: {
        cookie: AUTH_COOKIE_HEADER,
      },
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves the personal workspace home at /mira without changing the address', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('https://tuturuuu.com/mira?chat=1')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toMatch(
      /^https:\/\/tuturuuu\.com\/(en|vi)\/personal\?chat=1$/u
    );
    expect(mocks.authProxy).toHaveBeenCalled();
  });

  it('canonicalizes a localized Mira address to /mira with the locale cookie', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/vi/mira?chat=1')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/mira?chat=1'
    );
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('set-cookie')).toContain('NEXT_LOCALE=vi');
  });

  it('keeps the cookie locale when serving /mira in place', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/mira', {
        headers: { cookie: `${AUTH_COOKIE_HEADER}; NEXT_LOCALE=vi` },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'http://localhost/vi/personal'
    );
  });

  it('returns the auth redirect for a signed-out visitor to /mira', async () => {
    const loginRedirect = NextResponse.redirect(
      'http://localhost/login?returnUrl=%2Fmira'
    );
    mocks.authProxy.mockResolvedValue(loginRedirect);

    const { proxy } = await import('../proxy');
    const response = await proxy(new NextRequest('http://localhost/mira'));

    expect(response.headers.get('location')).toBe(
      'http://localhost/login?returnUrl=%2Fmira'
    );
    const authOptions = mocks.createCentralizedAuthProxy.mock.calls[0]?.[0] as
      | { isPublicPath?: (pathname: string) => boolean }
      | undefined;
    expect(authOptions?.isPublicPath?.('/mira')).toBe(false);
  });

  it.each([
    ['http://localhost/rewise', 'http://localhost/mira'],
    ['http://localhost/rewise/personal/c/chat-1', 'http://localhost/mira'],
    ['http://localhost/vi/rewise/personal/new', 'http://localhost/vi/mira'],
  ])('redirects the retired Rewise path %s to Mira', async (url, target) => {
    const { proxy } = await import('../proxy');
    const response = await proxy(new NextRequest(url));

    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(target);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('leaves workspace paths that only start with rewise alone', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/rewise-team/tasks')
    );

    expect(response.status).not.toBe(308);
  });

  it.each(['GET', 'HEAD'])(
    'rewrites %s /mira/api/build-info to /api/build-info without auth or locale cookies',
    async (method) => {
      const { proxy } = await import('../proxy');
      const response = await proxy(
        new NextRequest('http://localhost/mira/api/build-info', {
          method,
          headers: {
            cookie: AUTH_COOKIE_HEADER,
            authorization: 'Bearer sensitive-token',
          },
        })
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(response.headers.get('x-middleware-rewrite')).toBe(
        'http://localhost/api/build-info'
      );
      expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
      expect(
        response.headers.get('x-middleware-request-authorization')
      ).toBeNull();
      expect(mocks.authProxy).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
    }
  );

  it('rewrites an anonymous GET /mira/api/build-info probe without browser headers', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/mira/api/build-info')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'http://localhost/api/build-info'
    );
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('enforces the API rate-limit guard on /mira/api/build-info', async () => {
    mocks.guardApiProxyRequest.mockResolvedValue(
      NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    );
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/mira/api/build-info')
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('does not rewrite non-GET/HEAD requests to /mira/api/build-info', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/mira/api/build-info', {
        method: 'POST',
      })
    );

    expect(response.headers.get('x-middleware-rewrite')).not.toBe(
      'http://localhost/api/build-info'
    );
  });
});
