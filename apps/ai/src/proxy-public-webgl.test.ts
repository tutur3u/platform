// @vitest-environment node
import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { guard, refresh, renew } = vi.hoisted(() => ({
  guard: vi.fn(),
  refresh: vi.fn(),
  renew: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({ updateSession: renew }));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: guard,
  hasAuthenticatedBearerToken: () => false,
  isTrustedProxyBypassRequest: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', async (actual) => ({
  ...(await actual<typeof import('@tuturuuu/auth/proxy')>()),
  appSessionFailureResponse: () =>
    NextResponse.json({ error: 'Missing app session' }, { status: 401 }),
  consumeVerifyTokenRequest: vi.fn(),
  preserveMfaRecoveryCookies: (_request: NextRequest, response: NextResponse) =>
    response,
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: refresh,
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

function request(path: string, method = 'GET', credentials = false) {
  return new NextRequest(`https://ai.example.test${path}`, {
    method,
    headers: credentials
      ? { cookie: 'stale=fixture', authorization: 'Bearer invalid-fixture' }
      : {},
  });
}

const WEBGL =
  '/api/v1/workspaces/fixture/external-projects/assets/fixture/webgl';

describe('published WebGL asset delivery', () => {
  beforeEach(() => {
    guard.mockReset().mockResolvedValue(null);
    refresh
      .mockReset()
      .mockResolvedValue({ ok: false, error: 'Missing app session' });
  });

  it.each([
    ['GET', WEBGL],
    ['GET', `${WEBGL}/index.html`],
    ['HEAD', `${WEBGL}/Build/game.wasm.br`],
  ])(
    'passes signed-out %s %s through behind the API guard',
    async (method, path) => {
      for (const credentials of [false, true]) {
        const req = request(path, method, credentials);
        const response = await proxy(req);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-middleware-next')).toBe('1');
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(guard).toHaveBeenLastCalledWith(req, {
          prefixBase: 'proxy:ai:api',
        });
        expect(refresh).not.toHaveBeenCalled();
        if (credentials) {
          expect(req.headers.get('cookie')).toBe('stale=fixture');
        }
      }
    }
  );

  it('preserves an API guard denial', async () => {
    const denied = NextResponse.json(
      { error: 'Rate limited' },
      { status: 429 }
    );
    guard.mockResolvedValueOnce(denied);
    expect(await proxy(request(`${WEBGL}/game.js`))).toBe(denied);
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', `${WEBGL}/game.js`],
    ['GET', '/api/storefront-probe.json'],
    ['GET', '/api/v1/workspaces/fixture/tasks/export.json'],
    [
      'GET',
      '/api/v1/workspaces/fixture/external-projects/assets/fixture/webgl-other/game.js',
    ],
    ['GET', '/api/v1/workspaces/fixture/external-projects/assets/webgl'],
  ])('requires a session for %s %s', async (method, path) => {
    const response = await proxy(request(path, method, true));
    expect(response.status).toBe(401);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe('browser sessions on public AI paths', () => {
  beforeEach(() => {
    guard.mockReset().mockResolvedValue(null);
    refresh.mockReset();
  });

  it('checks and forwards /v1/ requests without cookies', async () => {
    const response = await proxy(request('/v1/usage', 'GET', true));
    const checked = guard.mock.calls[0]?.[0] as NextRequest;
    expect(checked.headers.get('cookie')).toBeNull();
    expect(checked.cookies.getAll()).toEqual([]);
    expect(checked.headers.get('authorization')).toBe('Bearer invalid-fixture');
    expect(response.headers.get('x-middleware-next')).toBe('1');
    const forwarded = response.headers.get('x-middleware-override-headers');
    expect(forwarded?.split(',')).toContain('authorization');
    expect(forwarded?.split(',')).not.toContain('cookie');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('renews the session before the check of a public asset', async () => {
    renew.mockImplementationOnce(async (req: NextRequest) => {
      req.cookies.set('sb-project-auth-token', 'new');
      return { res: NextResponse.next(), claims: null };
    });
    const req = new NextRequest(`https://ai.example.test${WEBGL}`, {
      headers: { cookie: 'sb-project-auth-token=old' },
    });
    guard.mockImplementationOnce(async (checked: NextRequest) => {
      expect(checked.cookies.get('sb-project-auth-token')?.value).toBe('new');
      return null;
    });
    expect((await proxy(req)).status).toBe(200);
    expect(renew).toHaveBeenCalledOnce();
    expect(guard).toHaveBeenCalledOnce();
  });
});
