import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), guard: vi.fn() }));
vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (_request: unknown, response: unknown) => response,
  getAppSessionClaimsFromRequest: () => null,
  hasSupportedSupabaseAuthCookie: () => false,
  hasWebAppSessionTokenFromRequest: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  appSessionFailureResponse: () =>
    NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
  consumeVerifyTokenRequest: vi.fn(),
  getRequestHeadersWithResponseCookies: vi.fn(),
  preserveMfaRecoveryCookies: (_request: unknown, response: unknown) =>
    response,
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: mocks.refresh,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: mocks.guard,
  hasAuthenticatedBearerToken: (headers: Headers) =>
    headers.has('authorization'),
}));
vi.mock('next-intl/middleware', () => ({ default: () => vi.fn() }));

import { proxy } from './proxy';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue(null);
  mocks.refresh.mockResolvedValue({
    ok: false,
    error: 'missing-session',
    response: NextResponse.next(),
  });
});

describe('public deployment identity boundary', () => {
  it.each(['GET', 'HEAD'])(
    'admits exact %s without ambient identity or refresh',
    async (method) => {
      const request = new NextRequest(
        'https://contacts.tuturuuu.com/api/build-info',
        {
          method,
          headers: {
            accept: 'application/json',
            cookie: 'tuturuuu_app_session=expired; fixture=ambient',
            authorization: 'Bearer expired',
          },
        }
      );
      const response = await proxy(request);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(response.headers.getSetCookie()).toEqual([]);
      const overrides = response.headers
        .get('x-middleware-override-headers')
        ?.split(',');
      expect(overrides).toContain('accept');
      expect(response.headers.get('x-middleware-request-accept')).toBe(
        'application/json'
      );
      expect(overrides).not.toContain('cookie');
      expect(overrides).not.toContain('authorization');
      expect(response.headers.has('x-middleware-request-authorization')).toBe(
        false
      );
      expect(response.headers.has('x-middleware-request-cookie')).toBe(false);
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(mocks.guard).toHaveBeenCalledOnce();
      expect(request.headers.has('authorization')).toBe(false);
      expect(request.headers.has('cookie')).toBe(false);
      expect(request.cookies.getAll()).toEqual([]);
    }
  );

  it.each([
    ['POST', '/api/build-info'],
    ['DELETE', '/api/build-info'],
    ['GET', '/api/build-info/extra'],
    ['GET', '/api/build-information'],
    ['GET', '/api/build-info/'],
    ['GET', '/api/Build-Info'],
    ['GET', '/api//build-info'],
    ['GET', '/api/build-info%2f'],
    ['OPTIONS', '/api/build-info'],
    ['GET', '/api/v1/workspaces/synthetic-workspace/users'],
  ])('keeps the session boundary for %s %s', async (method, pathname) => {
    const response = await proxy(
      new NextRequest(`https://contacts.tuturuuu.com${pathname}`, { method })
    );
    expect(response.status).toBe(401);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.guard).not.toHaveBeenCalled();
  });

  it('admits the stamp on the /contacts mount', async () => {
    const request = new NextRequest(
      'https://tuturuuu.com/contacts/api/build-info',
      {
        headers: { cookie: 'fixture=ambient' },
        nextConfig: { basePath: '/contacts' },
      }
    );
    expect(request.nextUrl.pathname).toBe('/api/build-info');
    const response = await proxy(request);
    expect(response.status).toBe(200);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(request.headers.has('cookie')).toBe(false);
  });

  it('keeps the guard as the gate for the public read', async () => {
    mocks.guard.mockResolvedValue(
      NextResponse.json({ error: 'Too Many Requests' }, { status: 429 })
    );
    const response = await proxy(
      new NextRequest('https://contacts.tuturuuu.com/api/build-info')
    );
    expect(response.status).toBe(429);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
