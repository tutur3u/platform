import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAnonymousApiProxyCases } from './proxy-anonymous-api-cases';
import { PUBLIC_MARKETING_ALIAS_CASES } from './public-marketing-alias-cases';
import { AUTH_COOKIE_HEADER } from './required-mfa-proxy-fixture';
import { createAuthenticatedSupabaseClient } from './staff-session-proxy-fixture';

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

function getProxyOptions() {
  return mocks.createCentralizedAuthProxy.mock.calls[0]?.[0] as
    | { isPublicPath?: (pathname: string) => boolean }
    | undefined;
}

describe('web proxy api handling', () => {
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
    vi.unstubAllEnvs();
  });

  const navigationHeaders = {
    accept: 'text/html',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };

  it.each(['GET', 'HEAD'])(
    'redirects mounted Wiki %s before auth and personal normalization',
    async (method) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks,wiki');
      const { proxy } = await import('../proxy');
      const workspace = '11111111-1111-4111-8111-111111111111';
      const response = await proxy(
        new NextRequest(
          `https://tuturuuu.com/vi/${workspace}/wiki/space/page?ref=a&ref=b`,
          { method, headers: navigationHeaders }
        )
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/wiki/${workspace}/space/page?ref=a&ref=b`
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toEqual(
        expect.arrayContaining([
          'accept',
          'sec-fetch-mode',
          'sec-fetch-dest',
          'upgrade',
          'rsc',
          'next-router-state-tree',
          'next-router-prefetch',
        ])
      );
      expect(response.cookies.get('NEXT_LOCALE')?.value).toBe('vi');
      expect(mocks.authProxy).not.toHaveBeenCalled();
      expect(mocks.isPersonalWorkspace).not.toHaveBeenCalled();
    }
  );

  it.each(['en', 'vi'])(
    'sets a secure host-only shared preference for explicit %s',
    async (locale) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
      const { proxy } = await import('../proxy');
      const response = await proxy(
        new NextRequest(`https://tuturuuu.com/${locale}/acme/wiki`, {
          headers: navigationHeaders,
        })
      );
      expect(response.headers.get('location')).toBe(
        'https://tuturuuu.com/wiki/acme'
      );
      const cookie = response.headers.get('set-cookie');
      expect(cookie).toContain(`NEXT_LOCALE=${locale};`);
      expect(cookie).toMatch(/; Path=\/(?:;|$)/i);
      expect(cookie).toMatch(/; Secure(?:;|$)/i);
      expect(cookie).toMatch(/; SameSite=Lax(?:;|$)/i);
      expect(cookie).not.toMatch(/domain=|max-age=|expires=/i);
    }
  );

  it.each([
    '/acme/wiki',
    '/ab/wiki',
    // RESERVED_WORKSPACE_HANDLES in @tuturuuu/utils/workspace-handle
    // includes both locales and the lookup is case-insensitive.
    '/EN/wiki',
    '/VI/wiki',
    '/Vi/wiki',
    '/en-US/wiki',
    '/xx/acme/wiki',
    '/EN/acme/wiki',
    '/en-US/acme/wiki',
    '/vi;/acme/wiki',
    '//acme/wiki',
  ])('does not set a locale from %s', async (path) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));
    const response = await proxy(
      new NextRequest('https://tuturuuu.com' + path, {
        headers: navigationHeaders,
      })
    );
    expect(response.headers.get('location')).toBe(
      path === '/acme/wiki' || path === '/ab/wiki' || path === '/en-US/wiki'
        ? 'https://tuturuuu.com/wiki/' + path.split('/')[1]
        : login
    );
    expect(response.cookies.get('NEXT_LOCALE')).toBeUndefined();
  });

  it.each([
    ['POST', {}, ''],
    ['PUT', {}, ''],
    ['DELETE', {}, ''],
    ['GET', { 'sec-fetch-mode': 'cors' }, ''],
    ['GET', { 'sec-fetch-mode': 'no-cors' }, ''],
    ['GET', { 'sec-fetch-dest': 'empty' }, ''],
    ['GET', { 'sec-fetch-dest': 'iframe' }, ''],
    ['GET', { accept: 'text/x-component, text/html;q=0.2' }, ''],
    ['GET', { upgrade: 'websocket' }, ''],
    ['GET', { RSC: '1' }, ''],
    ['GET', { 'Next-Router-State-Tree': 'tree' }, ''],
    ['GET', { 'Next-Router-Prefetch': '1' }, ''],
    ['GET', {}, '?_rsc=flight'],
  ] as const)('leaves %s %j %s with Web', async (method, headers, query) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));
    const response = await proxy(
      new NextRequest('https://tuturuuu.com/team/wiki/page' + query, {
        method,
        headers: { ...navigationHeaders, ...headers },
      })
    );
    expect(response.headers.get('location')).toBe(login);
  });

  it('keeps Web auth in control when Wiki is unmounted', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));

    const response = await proxy(
      new NextRequest('https://tuturuuu.com/personal/wiki/space/page', {
        headers: navigationHeaders,
      })
    );

    expect(mocks.authProxy).toHaveBeenCalledOnce();
    expect(response.headers.get('location')).toBe(login);
  });

  it('returns proxy guard responses for API requests before auth', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests' },
      { status: 429 }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/auth/mobile/send-otp', {
        method: 'POST',
        body: '{}',
        headers: {
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        prefixBase: 'proxy:web:api',
        trustedBypassRules: expect.any(Array),
      })
    );
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('adds a trusted proxy guard bypass only for verified exact Tuturuuu CLI tokens', async () => {
    mocks.verifyCliAccessToken.mockReturnValue({
      claims: {
        email: 'member@tuturuuu.com',
        sub: 'cli-staff',
      },
      ok: true,
    });
    mocks.isExactTuturuuuDotComEmail.mockReturnValue(true);
    mocks.createAdminClient.mockResolvedValue({
      auth: {
        admin: {
          getUserById: async () => ({
            data: {
              user: {
                id: 'cli-staff',
                email: 'member@tuturuuu.com',
                email_confirmed_at: '2026-01-01',
                identities: [{ provider: 'email', identity_data: {} }],
              },
            },
            error: null,
          }),
        },
      },
    });

    const { proxy } = await import('../proxy');
    await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          authorization: 'Bearer ttr_app_valid',
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    const options = mocks.guardApiProxyRequest.mock.calls[0]?.[1];
    const rule = options?.trustedBypassRules?.[0];

    expect(
      rule?.matches(
        '/api/v1/users/me/configs/demo',
        new Headers({
          authorization: 'Bearer ttr_app_valid',
        })
      )
    ).toBe(true);
    expect(mocks.verifyCliAccessToken).toHaveBeenCalledWith('ttr_app_valid');
    expect(mocks.isExactTuturuuuDotComEmail).toHaveBeenCalledWith(
      'member@tuturuuu.com'
    );
  });

  it('denies proxy guard bypass for non-Tuturuuu or tampered CLI tokens', async () => {
    const { proxy } = await import('../proxy');
    await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          authorization: 'Bearer ttr_app_invalid',
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    const options = mocks.guardApiProxyRequest.mock.calls[0]?.[1];
    const rule = options?.trustedBypassRules?.[0];

    mocks.verifyCliAccessToken.mockReturnValueOnce({
      claims: {
        email: 'member@example.com',
      },
      ok: true,
    });
    mocks.isExactTuturuuuDotComEmail.mockReturnValueOnce(false);
    expect(
      rule?.matches(
        '/api/v1/users/me/configs/demo',
        new Headers({
          authorization: 'Bearer ttr_app_non_tuturuuu',
        })
      )
    ).toBe(false);

    mocks.verifyCliAccessToken.mockReturnValueOnce({
      error: 'signature mismatch',
      ok: false,
    });
    expect(
      rule?.matches(
        '/api/v1/users/me/configs/demo',
        new Headers({
          authorization: 'Bearer ttr_app_tampered',
        })
      )
    ).toBe(false);
  });

  it('lets oversized API payloads reach the proxy guard so they return 413 instead of suspicious-request 400', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Payload Too Large', message: 'Request body exceeds limit' },
      { status: 413 }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'PUT',
        headers: {
          'content-length': `${600 * 1024}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0',
        },
        body: JSON.stringify({ value: 'x'.repeat(1024) }),
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(413);
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('passes clean API requests through without invoking auth flow', async () => {
    mocks.guardApiProxyRequest.mockResolvedValue(null);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('keeps signed-in browser requests out of the suspicious-anonymous gate', async () => {
    const { proxy } = await import('../proxy');
    const url = new URL(
      'http://localhost/api/v1/workspaces/ws-1/users/groups/possible-excluded'
    );
    for (let i = 0; i < 30; i += 1) {
      url.searchParams.append('includedGroups', `group-${i}`);
    }

    const response = await proxy(
      new NextRequest(url, {
        method: 'GET',
        headers: {
          cookie:
            'sb-resolved-kingfish-21146-auth-token.0=base64-validvalue; theme=dark',
        },
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
  });

  it('blocks malformed Supabase auth cookies at the API proxy layer', async () => {
    mocks.getMalformedSupabaseAuthCookieNames.mockReturnValue([
      'sb-test-auth-token',
    ]);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'malformed-supabase-auth-cookie'
    );
    expect(response.cookies.get('sb-test-auth-token')?.value).toBe('');
    expect(mocks.recordMalformedAuthCookieEdge).toHaveBeenCalledWith(
      '203.0.113.10'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('clears malformed browser auth cookies without escalating to an IP block', async () => {
    const now = new Date(Date.now());

    mocks.getMalformedSupabaseAuthCookieNames.mockReturnValue([
      'sb-test-auth-token',
    ]);
    mocks.isIPBlockedEdge.mockResolvedValue({
      id: 'block-1',
      blockLevel: 1,
      reason: 'api_abuse',
      blockedAt: now,
      expiresAt: new Date(Date.now() + 300_000),
    });
    mocks.recordMalformedAuthCookieEdge.mockResolvedValue({
      id: 'block-2',
      blockLevel: 1,
      reason: 'api_abuse',
      blockedAt: now,
      expiresAt: new Date(Date.now() + 300_000),
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          accept: 'application/json',
          cookie: 'sb-test-auth-token=invalid; theme=dark',
          'sec-fetch-mode': 'cors',
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
        },
      })
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'malformed-supabase-auth-cookie'
    );
    expect(response.headers.get('Retry-After')).toBeNull();
    expect(response.cookies.get('sb-test-auth-token')?.value).toBe('');
    expect(mocks.isIPBlockedEdge).not.toHaveBeenCalled();
    expect(mocks.recordMalformedAuthCookieEdge).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('escalates repeated malformed-cookie traffic into an IP block', async () => {
    const now = new Date(Date.now());

    mocks.getMalformedSupabaseAuthCookieNames.mockReturnValue([
      'sb-test-auth-token',
    ]);
    mocks.recordMalformedAuthCookieEdge.mockResolvedValue({
      id: 'block-1',
      blockLevel: 1,
      reason: 'api_abuse',
      blockedAt: now,
      expiresAt: new Date(Date.now() + 300_000),
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'ip-already-blocked'
    );
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(response.headers.get('Retry-After')).not.toBeNull();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });

  it('does not block bearer-token API requests with malformed browser cookies', async () => {
    mocks.getMalformedSupabaseAuthCookieNames.mockReturnValue([
      'sb-test-auth-token',
    ]);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          Authorization:
            'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature',
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('ignores reserved tilde workspace API segments before UUID-backed workspace checks', async () => {
    mocks.guardApiProxyRequest.mockResolvedValue(null);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/~/users/user-1/follow-up',
        {
          method: 'POST',
          body: '{}',
          headers: {
            'user-agent': 'Mozilla/5.0',
          },
        }
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('ignores literal placeholder workspace API segments before personal workspace checks', async () => {
    mocks.guardApiProxyRequest.mockResolvedValue(null);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/[locale]/users/user-1/follow-up',
        {
          method: 'POST',
          body: '{}',
          headers: {
            'user-agent': 'Mozilla/5.0',
          },
        }
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.isWorkspaceUuidLiteral).toHaveBeenCalledWith('[locale]');
    expect(mocks.isPersonalWorkspace).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('keeps workspace email rate-limit overrides inside proxy guard enforcement', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Payload Too Large', message: 'Request body exceeds limit' },
      { status: 413 }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);
    const secretsIn = vi.fn().mockResolvedValue({ count: 1, error: null });
    const secretsEq = vi.fn().mockReturnValue({ in: secretsIn });
    const secretsSelect = vi.fn().mockReturnValue({ eq: secretsEq });
    const adminFrom = vi.fn((table: string) => {
      if (table !== 'workspace_secrets') {
        throw new Error(`Unexpected table: ${table}`);
      }

      return { select: secretsSelect };
    });
    mocks.createAdminClient.mockResolvedValue({
      from: adminFrom,
    });

    const workspaceId = '00000000-0000-4000-8000-000000000123';
    const { proxy } = await import('../proxy');
    const emailRoute = `/api/v1/workspaces/${workspaceId}/user-groups/group-1/group-checks/post-1/email`;
    const response = await proxy(
      new NextRequest(`http://localhost${emailRoute}`, {
        method: 'POST',
        body: '{}',
        headers: {
          'content-length': `${600 * 1024}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(413);
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    expect(secretsSelect).toHaveBeenCalledWith('name', {
      count: 'exact',
      head: true,
    });
    expect(secretsEq).toHaveBeenCalledWith('ws_id', workspaceId);
    expect(secretsIn).toHaveBeenCalledWith('name', [
      'EMAIL_RATE_LIMIT_MINUTE',
      'EMAIL_RATE_LIMIT_HOUR',
      'EMAIL_RATE_LIMIT_DAY',
      'EMAIL_RATE_LIMIT_USER_MINUTE',
      'EMAIL_RATE_LIMIT_USER_HOUR',
      'EMAIL_RATE_LIMIT_RECIPIENT_HOUR',
      'EMAIL_RATE_LIMIT_RECIPIENT_DAY',
      'EMAIL_RATE_LIMIT_IP_MINUTE',
      'EMAIL_RATE_LIMIT_IP_HOUR',
    ]);
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);

    const options = mocks.guardApiProxyRequest.mock.calls[0]?.[1];
    expect(options).toEqual(
      expect.objectContaining({
        additionalRoutePolicies: [
          expect.objectContaining({ key: 'fleet-owner-notice' }),
          expect.objectContaining({ key: 'fleet-publisher' }),
          expect.objectContaining({ key: 'email-rate-limit-override' }),
        ],
        prefixBase: 'proxy:web:api',
        trustedBypassRules: expect.any(Array),
      })
    );
    expect(
      options?.additionalRoutePolicies?.[2]?.matches(
        new NextRequest(`http://localhost${emailRoute}`, { method: 'POST' })
      )
    ).toBe(true);
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  registerAnonymousApiProxyCases(mocks);

  it('keeps trusted bypass API routes out of the suspicious-anonymous gate', async () => {
    mocks.isTrustedProxyBypassRequest.mockReturnValue(true);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/cron/process-post-email-queue', {
        method: 'POST',
        body: '{}',
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
  });

  it('keeps storage unzip callbacks inside proxy guard enforcement', async () => {
    mocks.guardApiProxyRequest.mockResolvedValue(
      NextResponse.json(
        { error: 'Payload Too Large', message: 'Request body exceeds limit' },
        {
          status: 413,
        }
      )
    );

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/storage/auto-extract',
        {
          method: 'POST',
          body: '{}',
          headers: {
            Authorization: 'Bearer unzip-proxy-token',
            'content-type': 'application/json',
            'user-agent': 'Bun/1.2',
          },
        }
      )
    );

    expect(response.status).toBe(413);
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        prefixBase: 'proxy:web:api',
        trustedBypassRules: expect.any(Array),
      })
    );
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('keeps anonymous proxy guard rate-limit hits as route throttles', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'X-Proxy-Block-Reason': 'route-rate-limit',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(429);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'route-rate-limit'
    );
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(response.headers.get('X-RateLimit-User-Id')).toBeNull();
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('keeps forged bearer proxy guard rate-limit hits as route throttles', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'X-Proxy-Block-Reason': 'route-rate-limit',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/users/me/configs/demo', {
        method: 'GET',
        headers: {
          Authorization: 'Bearer aaa.bbb.ccc',
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(429);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'route-rate-limit'
    );
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('does not escalate human auth route-rate-limit responses into an IP block', async () => {
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'X-Proxy-Block-Reason': 'route-rate-limit',
          'X-RateLimit-Policy': 'password-login',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/api/v1/auth/password-login', {
        method: 'POST',
        body: '{}',
        headers: {
          'user-agent': 'Mozilla/5.0',
        },
      })
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(429);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'route-rate-limit'
    );
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('does not escalate signed-in browser route-rate-limit responses into an IP block', async () => {
    mocks.createClient.mockResolvedValue(
      createAuthenticatedSupabaseClient({
        email: 'member@example.com',
        id: 'user-1',
      })
    );
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'X-Proxy-Block-Reason': 'route-rate-limit',
          'X-RateLimit-Policy': 'users-me',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/users/database',
        {
          method: 'GET',
          headers: {
            cookie:
              'sb-resolved-kingfish-21146-auth-token.0=base64-validvalue; theme=dark',
            'user-agent': 'Mozilla/5.0',
          },
        }
      )
    );

    expect(response).toBe(guardResponse);
    expect(response.status).toBe(429);
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(response.headers.get('X-RateLimit-User-Id')).toBe('user-1');
    expect(response.headers.get('X-RateLimit-User-Email')).toBe(
      'member@example.com'
    );
    expect(response.headers.get('X-RateLimit-Warning')).toBeNull();
    expect(response.headers.get('X-RateLimit-Policy')).toBe('users-me');
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
  });

  it('allows verified exact Tuturuuu staff browser sessions through proxy rate limits with warning headers', async () => {
    mocks.createClient.mockResolvedValue(
      createAuthenticatedSupabaseClient({
        email: 'member@tuturuuu.com',
        id: 'staff-user-1',
      })
    );
    mocks.isExactTuturuuuDotComEmail.mockImplementation(
      (email: string | null | undefined) => email === 'member@tuturuuu.com'
    );
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'CF-Ray': 'ray-123',
          'Retry-After': '60',
          'X-Proxy-Block-Reason': 'route-rate-limit',
          'X-RateLimit-Limit': '600',
          'X-RateLimit-Policy': 'users-me',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': '1893456000',
          'X-RateLimit-Window': 'minute',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/users/database',
        {
          method: 'GET',
          headers: {
            cookie:
              'sb-resolved-kingfish-21146-auth-token.0=base64-validvalue; theme=dark',
            'user-agent': 'Mozilla/5.0',
          },
        }
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('X-RateLimit-Warning')).toBe(
      'staff-debug-bypass'
    );
    expect(response.headers.get('X-RateLimit-Debug-Bypass')).toBe(
      'tuturuuu-staff'
    );
    expect(response.headers.get('X-RateLimit-Original-Status')).toBe('429');
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(response.headers.get('X-RateLimit-User-Id')).toBe('staff-user-1');
    expect(response.headers.get('X-RateLimit-User-Email')).toBe(
      'member@tuturuuu.com'
    );
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(response.headers.get('X-RateLimit-Policy')).toBe('users-me');
    expect(response.headers.get('X-RateLimit-Window')).toBe('minute');
    expect(response.headers.get('CF-Ray')).toBe('ray-123');
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('allows verified exact Tuturuuu staff bearer sessions through proxy rate limits without reblocking the IP', async () => {
    mocks.createClient.mockResolvedValue(
      createAuthenticatedSupabaseClient({
        email: 'member@tuturuuu.com',
        id: 'staff-user-2',
      })
    );
    mocks.isExactTuturuuuDotComEmail.mockImplementation(
      (email: string | null | undefined) => email === 'member@tuturuuu.com'
    );
    mocks.recordSuspiciousApiRequestEdge.mockResolvedValue({
      id: 'block-5',
      blockLevel: 1,
      reason: 'api_abuse',
      blockedAt: new Date(Date.now()),
      expiresAt: new Date(Date.now() + 300_000),
    });
    const guardResponse = NextResponse.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'Retry-After': '60',
          'X-Proxy-Block-Reason': 'route-rate-limit',
          'X-RateLimit-Policy': 'time-tracking',
        },
      }
    );
    mocks.guardApiProxyRequest.mockResolvedValue(guardResponse);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/api/v1/workspaces/071e0fc7-9aa8-42d8-92e5-cc9b3aeec2f1/time-tracking/sessions?type=running',
        {
          method: 'GET',
          headers: {
            authorization: 'Bearer header.payload.signature',
            'user-agent': 'Mozilla/5.0',
          },
        }
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('X-RateLimit-Warning')).toBe(
      'staff-debug-bypass'
    );
    expect(response.headers.get('X-RateLimit-Debug-Bypass')).toBe(
      'tuturuuu-staff'
    );
    expect(response.headers.get('X-RateLimit-Original-Status')).toBe('429');
    expect(response.headers.get('X-RateLimit-Client-IP')).toBe('203.0.113.10');
    expect(response.headers.get('X-RateLimit-User-Id')).toBe('staff-user-2');
    expect(response.headers.get('X-RateLimit-User-Email')).toBe(
      'member@tuturuuu.com'
    );
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(response.headers.get('X-RateLimit-Policy')).toBe('time-tracking');
    expect(mocks.recordSuspiciousApiRequestEdge).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('bypasses auth and locale rewriting for the offline fallback route', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(new NextRequest('http://localhost/~offline'));

    expect(response.status).toBe(200);
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('redirects localized offline fallback requests to the canonical route', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/en/~offline?retry=1')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/~offline?retry=1'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('bypasses auth and locale rewriting for the browser-state recovery route', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/~recover-browser-state')
    );

    expect(response.status).toBe(200);
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('redirects localized browser-state recovery requests to the canonical route', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/en/~recover-browser-state?retry=1')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/~recover-browser-state?retry=1'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it.each(PUBLIC_MARKETING_ALIAS_CASES)(
    'redirects public marketing alias $url before auth',
    async ({ expectedLocation, url }) => {
      const { proxy } = await import('../proxy');
      const response = await proxy(new NextRequest(url));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(expectedLocation);
      expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
      expect(mocks.authProxy).not.toHaveBeenCalled();
    }
  );

  it('redirects old workspace mail dashboard routes to the mail app before auth', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/en/personal/mail/sent?mailbox=mailbox-1'
      )
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://mail.tuturuuu.localhost/personal/sent?mailbox=mailbox-1'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('redirects old workspace finance dashboard routes to the finance app before auth', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/en/personal/finance/invoices/invoice-1?status=paid'
      )
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://finance.tuturuuu.localhost/personal/invoices/invoice-1?status=paid'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it.each([
    {
      expectedLocation:
        'https://drive.tuturuuu.localhost/personal?folder=reports',
      url: 'http://localhost/en/personal/drive?folder=reports',
    },
    {
      expectedLocation: 'https://chat.tuturuuu.localhost/personal',
      url: 'http://localhost/en/personal/chat',
    },
    {
      expectedLocation:
        'https://track.tuturuuu.localhost/personal/history?period=week',
      url: 'http://localhost/en/personal/time-tracker/history?period=week',
    },
    {
      expectedLocation:
        'https://meet.tuturuuu.localhost/workspace/personal/meetings/meeting-1',
      url: 'http://localhost/en/personal/meet/meetings/meeting-1',
    },
    {
      expectedLocation: 'https://contacts.tuturuuu.localhost/personal/users',
      url: 'http://localhost/en/personal/users',
    },
    {
      expectedLocation:
        'https://contacts.tuturuuu.localhost/personal/posts?stage=pending_approval',
      url: 'http://localhost/en/personal/posts?stage=pending_approval',
    },
  ])(
    'redirects old workspace satellite route $url to its app before auth',
    async ({ expectedLocation, url }) => {
      const { proxy } = await import('../proxy');
      const response = await proxy(new NextRequest(url));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(expectedLocation);
      expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
      expect(mocks.authProxy).not.toHaveBeenCalled();
    }
  );

  it('returns a direct 404 for reserved root tilde routes', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(new NextRequest('http://localhost/~'));

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-tuturuuu-proxy-not-found')).toBe('/~');
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('returns a direct 404 for dot-prefixed root segments before they can fall through to locale or workspace resolution', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/.well-known/traffic-advice')
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-tuturuuu-proxy-not-found')).toBe(
      '/.well-known/traffic-advice'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('returns a direct 404 for localized dot-prefixed workspace-like segments before they can fall through', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/en/.well-known/traffic-advice')
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-tuturuuu-proxy-not-found')).toBe(
      '/en/.well-known/traffic-advice'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('redirects localized reserved tilde routes to the canonical root path', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/en/~unknown?retry=1')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/~unknown?retry=1'
    );
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('redirects localized bare tilde routes before they can fall through to workspace resolution', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/en/~?retry=1')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/~?retry=1');
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    expect(mocks.authProxy).not.toHaveBeenCalled();
  });

  it('falls back to the default locale when accept-language contains invalid values', async () => {
    mocks.authProxy.mockResolvedValue(NextResponse.next());

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/login', {
        headers: {
          'accept-language': '*,not-a_locale,en;q=0.8',
        },
      })
    );

    expect(response).toBeInstanceOf(NextResponse);
  });

  it('keeps signed-in localized login shells private without session lookups', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest(
        'http://localhost/en/login?returnUrl=/en/personal/tasks'
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(mocks.authProxy).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('serves signed-in add-account shells through the same private fast path', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest(
        'http://localhost/vi/add-account?returnUrl=/vi/personal/tasks'
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(mocks.authProxy).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('redirects root to the default workspace home without reading task navigation preferences', async () => {
    const supabaseClient = createAuthenticatedSupabaseClient();

    mocks.createClient.mockResolvedValue(supabaseClient);
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-1',
      personal: false,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(createSessionRequest('http://localhost/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/ws-1');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('redirects personal workspace roots to the web workspace home', async () => {
    const supabaseClient = createAuthenticatedSupabaseClient();

    mocks.createClient.mockResolvedValue(supabaseClient);
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'personal-ws-id',
      personal: true,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/?view=kanban')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/personal');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('skips default workspace redirect auth when root requests have no session cookie', async () => {
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-1',
      personal: false,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(new NextRequest('http://localhost/'));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.getUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('configures localized root paths as exact public auth paths', async () => {
    const { proxy } = await import('../proxy');
    await proxy(new NextRequest('http://localhost/en'));

    const authOptions = getProxyOptions();

    expect(authOptions?.isPublicPath?.('/en')).toBe(true);
    expect(authOptions?.isPublicPath?.('/vi')).toBe(true);
    expect(authOptions?.isPublicPath?.('/en/personal')).toBe(false);
    expect(authOptions?.isPublicPath?.('/vi/personal')).toBe(false);
  });

  it('configures only auth recovery routes as public auth paths', async () => {
    const { proxy } = await import('../proxy');
    await proxy(new NextRequest('http://localhost/auth/recovery/confirm'));

    const authOptions = getProxyOptions();

    expect(authOptions?.isPublicPath?.('/auth/recovery')).toBe(true);
    expect(authOptions?.isPublicPath?.('/auth/recovery/confirm')).toBe(true);
    expect(authOptions?.isPublicPath?.('/en/auth/recovery/confirm')).toBe(true);
    expect(authOptions?.isPublicPath?.('/vi/auth/recovery/confirm')).toBe(true);
    expect(authOptions?.isPublicPath?.('/personal')).toBe(false);
    expect(authOptions?.isPublicPath?.('/auth/mfa')).toBe(false);
    expect(authOptions?.isPublicPath?.('/auth/recovery-token')).toBe(false);
  });

  it('lets signed-out visitors reach not-found for unknown route shapes only', async () => {
    const { proxy } = await import('../proxy');
    await proxy(new NextRequest('http://localhost/some-nonexistent-path-xyz'));

    const authOptions = getProxyOptions();

    // Unknown shapes skip the login redirect; the [wsId] layout renders 404.
    for (const pathname of [
      '/some-nonexistent-path-xyz',
      '/en/acme-handle',
      '/vi/foo/bar',
    ])
      expect(authOptions?.isPublicPath?.(pathname), pathname).toBe(true);
    // Known shapes keep the login redirect exactly as before.
    for (const pathname of [
      '/calendar',
      '/onboarding',
      '/personal',
      '/internal/tasks',
      '/3f9a1c2e-1b2c-4d5e-8f90-0123456789ab',
      '/acme-handle/tasks',
      '/en/acme-handle/settings/members',
      '/settings',
      '/vi/settings/security',
      ...['whiteboards', 'sheets', 'slides'].flatMap((app) => [
        '/' + app,
        '/en/' + app,
        '/vi/' + app,
      ]),
    ])
      expect(authOptions?.isPublicPath?.(pathname), pathname).toBe(false);
  });

  it('serves anonymous roadmap requests from the worker without login or cookies', async () => {
    vi.useRealTimers();
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response('<html>roadmap</html>', {
          headers: {
            'cache-control': 'public, max-age=300',
            'cdn-cache-control': 'public, s-maxage=60',
            'content-type': 'text/html; charset=utf-8',
            'set-cookie': 'session=secret',
          },
          status: 200,
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { config, proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/roadmap/', {
        headers: {
          accept: 'text/html',
          authorization: 'Bearer secret',
          cookie: 'sb-auth=secret',
        },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('cdn-cache-control')).toBe(
      'public, s-maxage=60'
    );
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toBe('<html>roadmap</html>');
    expect(mocks.authProxy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const invocation = fetchMock.mock.calls[0];
    expect(invocation).toBeDefined();
    if (!invocation) return;
    const [url, init] = invocation;
    expect(String(url)).toBe('https://tuturuuu.com/roadmap');
    expect(String(url)).not.toContain('roadmap.tuturuuu.com');
    const sent = new Headers((init as RequestInit | undefined)?.headers);
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
    expect(sent.get('accept')).toBe('text/html');

    const authOptions = mocks.createCentralizedAuthProxy.mock.calls[0]?.[0] as
      | {
          isPublicPath?: (pathname: string) => boolean;
          publicPaths?: string[];
        }
      | undefined;
    expect(authOptions?.isPublicPath?.('/roadmap')).toBe(true);
    expect(authOptions?.isPublicPath?.('/roadmap/')).toBe(true);
    expect(authOptions?.isPublicPath?.('/roadmap/assets/app.js')).toBe(true);
    expect(authOptions?.isPublicPath?.('/en/roadmap/assets/app.js')).toBe(true);
    expect(authOptions?.isPublicPath?.('/personal')).toBe(false);
    // The roadmap matcher is exact, not a prefix. A bare `/roadmap-private` is
    // now an unknown route shape (public for auth, renders 404; USER M-6), so
    // prove the prefix with a known workspace-child shape instead.
    expect(authOptions?.isPublicPath?.('/roadmap-private/tasks')).toBe(false);
    expect(authOptions?.publicPaths).not.toEqual(
      expect.arrayContaining(['/roadmap'])
    );
    expect(config.matcher).toEqual(
      expect.arrayContaining(['/roadmap', '/roadmap/:path*'])
    );
    vi.unstubAllGlobals();
  });

  it('serves the bare roadmap path from the worker root without redirecting', async () => {
    vi.useRealTimers();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<html>roadmap</html>', {
        headers: { 'content-type': 'text/html' },
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/roadmap?view=now')
    );

    // Next strips the trailing slash before the proxy runs and the worker
    // redirects the bare form, so a redirect here would loop: the root is
    // requested from the worker directly.
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://tuturuuu.com/roadmap?view=now'
    );
    expect(mocks.authProxy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it.each([
    ['/personal', 307, 'http://localhost/login'],
    ['/vi/settings/security', 503, null],
  ])('preserves the auth response on %s', async (path, status, location) => {
    const authResponse = location
      ? NextResponse.redirect(location)
      : new NextResponse('MFA unavailable', { status });
    mocks.authProxy.mockResolvedValue(authResponse);

    const { proxy } = await import('../proxy');
    expect(await proxy(new NextRequest(`http://localhost${path}`))).toBe(
      authResponse
    );
    expect(mocks.getUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('keeps the legacy signup entry public for its login redirect', async () => {
    const { proxy } = await import('../proxy');
    await proxy(new NextRequest('http://localhost/signup'));

    const authOptions = mocks.createCentralizedAuthProxy.mock.calls[0]?.[0] as
      | {
          publicPaths?: string[];
        }
      | undefined;

    expect(authOptions?.publicPaths).toEqual(
      expect.arrayContaining(['/signup', '/en/signup'])
    );
  });

  it('opens Profile for an incomplete user visiting legacy settings', async () => {
    mocks.createClient.mockResolvedValue(
      createAuthenticatedSupabaseClient({ id: 'user-1' })
    );

    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/settings')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/personal?settingsDialog=open&settingsTab=profile'
    );
    expect(mocks.hasPendingWorkspaceInvitations).not.toHaveBeenCalled();
  });

  it('lets add-account persist multi-account sessions', async () => {
    mocks.createClient.mockResolvedValue(
      createAuthenticatedSupabaseClient({
        email: 'new-account@example.com',
        id: 'user-2',
      })
    );

    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest(
        'http://localhost/add-account?returnUrl=%2Fen%2Fpersonal%2Ftasks'
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps protected routes available when an invite is pending', async () => {
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.hasPendingWorkspaceInvitations.mockResolvedValue(true);

    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/personal')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mocks.hasPendingWorkspaceInvitations).not.toHaveBeenCalled();
  });

  it.each([
    ['/dashboard', '/ws-1'],
    [
      '/vi/settings/SeCuRiTy?x=1&x=2&settingsTab=appearance',
      '/vi/ws-1?x=1&x=2&settingsTab=security&settingsDialog=open',
    ],
    [
      '/another-workspace/settings/account/notifications?ref=email',
      '/ws-1?ref=email&settingsDialog=open&settingsTab=notifications',
    ],
  ])(
    'redirects %s to the default workspace dashboard',
    async (path, target) => {
      mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
      mocks.getUserDefaultWorkspace.mockResolvedValue({ id: 'ws-1' });

      const { proxy } = await import('../proxy');
      const response = await proxy(
        createSessionRequest(`http://localhost${path}`)
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `http://localhost${target}`
      );
      expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    }
  );

  it('ignores task navigation preferences when redirecting personal workspace roots', async () => {
    const workspaceConfigBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          value: JSON.stringify({
            target: 'tasks',
            submodule: 'boards',
          }),
        },
      }),
    };
    const userConfigBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { value: 'true' },
      }),
    };
    const defaultBoardBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: 'board-1' },
        error: null,
      }),
    };
    const adminFrom = vi.fn((table: string) => {
      if (table === 'user_workspace_configs') return workspaceConfigBuilder;
      if (table === 'user_configs') return userConfigBuilder;
      return defaultBoardBuilder;
    });

    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.createAdminClient.mockResolvedValue({
      from: adminFrom,
    });
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-personal',
      personal: true,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(createSessionRequest('http://localhost/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/personal');
    expect(adminFrom).not.toHaveBeenCalledWith('user_workspace_configs');
    expect(adminFrom).not.toHaveBeenCalledWith('user_configs');
    expect(adminFrom).not.toHaveBeenCalledWith('workspace_boards');
  });

  it('preserves locale when redirecting root to the default workspace home', async () => {
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-1',
      personal: false,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(createSessionRequest('http://localhost/vi'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/vi/ws-1');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('preserves locale when redirecting the legacy dashboard alias to workspace home', async () => {
    const adminQueryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };

    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.createAdminClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(adminQueryBuilder),
    });
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-personal',
      personal: true,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/vi/dashboard')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/vi/personal'
    );
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalledWith(
      'dashboard',
      expect.anything()
    );
  });

  it('normalizes the internal tasks entry to Kanban mode', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/internal/tasks')
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost/internal/tasks?view=kanban'
    );
  });

  it('preserves locale and query params when normalizing internal tasks', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      createSessionRequest('http://localhost/vi/internal/tasks?task=task-1')
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/vi/internal/tasks');
    expect(location.searchParams.get('task')).toBe('task-1');
    expect(location.searchParams.get('view')).toBe('kanban');
  });

  it('does not apply configured board navigation on direct personal workspace home paths', async () => {
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/personal?task=task-1')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.getUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it('preserves direct workspace home paths instead of applying configured board navigation', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';

    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(`http://localhost/${workspaceId}?task=task-1`)
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mocks.normalizeWorkspaceId).toHaveBeenCalledWith(
      workspaceId,
      expect.anything()
    );
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('leaves non-UUID workspace home slugs on their home route', async () => {
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/team-slug?task=task-1')
    );

    expect(mocks.normalizeWorkspaceId).toHaveBeenCalledWith(
      'team-slug',
      expect.anything()
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('skips workspace-home admin reads when the user is not a workspace member', async () => {
    const adminFrom = vi.fn();
    mocks.verifyWorkspaceMembershipType.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.createAdminClient.mockResolvedValue({
      from: adminFrom,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/11111111-1111-4111-8111-111111111111')
    );

    expect(response.status).toBe(200);
    expect(adminFrom).not.toHaveBeenCalled();
  });

  it('denies guest workspace home routes before default navigation admin reads', async () => {
    const adminFrom = vi.fn();
    mocks.verifyWorkspaceMembershipType.mockResolvedValueOnce({
      ok: true,
      membershipType: 'GUEST',
    });
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.createAdminClient.mockResolvedValue({
      from: adminFrom,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest('http://localhost/11111111-1111-4111-8111-111111111111')
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-tuturuuu-proxy-not-found')).toBe(
      '/11111111-1111-4111-8111-111111111111'
    );
    expect(adminFrom).not.toHaveBeenCalled();
  });

  it.each([
    '/11111111-1111-4111-8111-111111111111/unknown',
    '/vi/integrations/unknown',
  ])(
    'denies guest access to %s without mapped permissions',
    async (pathname) => {
      mocks.verifyWorkspaceMembershipType.mockResolvedValueOnce({
        ok: true,
        membershipType: 'GUEST',
      });
      mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
      const { proxy } = await import('../proxy');
      const response = await proxy(
        new NextRequest(`http://localhost${pathname}`)
      );

      expect(response.status).toBe(404);
      expect(response.headers.get('x-middleware-rewrite')).toBeNull();
      expect(response.headers.get('x-tuturuuu-proxy-not-found')).toBe(pathname);
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
    }
  );

  it('allows guest dashboard routes when the mapped guest default is enabled', async () => {
    const defaultPermissionsBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn(),
    };
    defaultPermissionsBuilder.eq
      .mockReturnValueOnce(defaultPermissionsBuilder)
      .mockReturnValueOnce(defaultPermissionsBuilder)
      .mockResolvedValueOnce({
        data: [{ permission: 'manage_projects' }],
        error: null,
      });
    const adminFrom = vi.fn().mockReturnValue(defaultPermissionsBuilder);

    mocks.verifyWorkspaceMembershipType.mockResolvedValueOnce({
      ok: true,
      membershipType: 'GUEST',
    });
    mocks.createClient.mockResolvedValue(createAuthenticatedSupabaseClient());
    mocks.createAdminClient.mockResolvedValue({
      from: adminFrom,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        'http://localhost/11111111-1111-4111-8111-111111111111/tasks'
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'http://localhost/en/11111111-1111-4111-8111-111111111111/tasks'
    );
    expect(adminFrom).toHaveBeenCalledWith('workspace_default_permissions');
  });

  it('ignores stale task board navigation when redirecting root to workspace home', async () => {
    const supabaseClient = createAuthenticatedSupabaseClient();

    const configSelectBuilder = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          value: JSON.stringify({
            target: 'tasks',
            submodule: 'boards',
            boardId: 'deleted-board',
          }),
        },
      }),
    };

    const adminQueryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };

    const adminUpsert = vi.fn().mockResolvedValue({ error: null });
    const adminClient = {
      from: vi.fn((table: string) => {
        if (table === 'user_workspace_configs') {
          return {
            select: vi.fn().mockReturnValue(configSelectBuilder),
            upsert: adminUpsert,
          };
        }

        if (table === 'workspace_boards') {
          return adminQueryBuilder;
        }

        return adminQueryBuilder;
      }),
    };

    mocks.createClient.mockResolvedValue(supabaseClient);
    mocks.createAdminClient.mockResolvedValue(adminClient);
    mocks.getUserDefaultWorkspace.mockResolvedValue({
      id: 'ws-1',
      personal: false,
    });

    const { proxy } = await import('../proxy');
    const response = await proxy(createSessionRequest('http://localhost/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/ws-1');
    expect(adminClient.from).not.toHaveBeenCalled();
    expect(adminUpsert).not.toHaveBeenCalled();
  });
});
