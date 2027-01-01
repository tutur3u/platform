import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authProxy: vi.fn(),
  createCentralizedAuthProxy: vi.fn(),
  guard: vi.fn(),
  mounted: { value: false },
  resolveSession: vi.fn(),
}));

vi.mock('@tuturuuu/auth/proxy', async (actual) => ({
  ...(await actual<typeof import('@tuturuuu/auth/proxy')>()),
  createCentralizedAuthProxy: (
    ...args: Parameters<typeof mocks.createCentralizedAuthProxy>
  ) => {
    mocks.createCentralizedAuthProxy(...args);
    return mocks.authProxy;
  },
  createMountedAppAuth: () => ({
    isMounted: () => mocks.mounted.value,
    auth: vi.fn(),
    resolveSession: mocks.resolveSession,
  }),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: mocks.guard,
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

import { config, proxy } from './proxy';

// Captured at import time: the proxy builds its auth middleware once.
const authOptions = mocks.createCentralizedAuthProxy.mock.calls[0]?.[0];
const matchesProxy = (pathname: string) =>
  new RegExp(`^${config.matcher[0]}$`, 'u').test(pathname);

describe('Docs proxy', () => {
  it.each([
    '/',
    '/en/acme',
    '/acme.corp',
    '/en/acme.corp/notes',
    '/vi/acme/00000000-0000-4000-8000-000000000001',
    '/verify-token',
  ])('runs the session check for %s', (path) => {
    expect(matchesProxy(path)).toBe(true);
  });

  it.each([
    '/assets/index-abc123.js',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
  ])('serves the static asset %s without the proxy', (path) => {
    expect(matchesProxy(path)).toBe(false);
  });

  it('authorizes every page against the docs-app session with no public paths', () => {
    expect(authOptions).toMatchObject({
      appSession: { targetApp: 'docs-app' },
      publicPaths: [],
      skipApiRoutes: true,
    });
  });

  it.each(['/api/auth/refresh-app-session', '/api/auth/verify-app-token'])(
    'refuses the local session writer %s on the apex mount',
    async (path) => {
      mocks.mounted.value = true;
      // The bridge hands the proxy the app-relative path on the mount.
      const response = await proxy(
        new NextRequest(`https://tuturuuu.com${path}`, { method: 'POST' })
      );
      mocks.mounted.value = false;
      expect(response?.status).toBe(404);
    }
  );

  describe('on the apex mount', () => {
    const send = (path: string) =>
      proxy(new NextRequest(`https://tuturuuu.com${path}`, { method: 'POST' }));

    beforeEach(() => {
      mocks.mounted.value = true;
      mocks.guard.mockReset().mockResolvedValue(null);
      mocks.resolveSession.mockReset().mockResolvedValue({
        ok: false,
        error: 'Account assurance unavailable',
      });
    });
    afterEach(() => {
      mocks.mounted.value = false;
    });

    it('lets a sign-out through without a usable session', async () => {
      const response = await send('/api/auth/logout');
      expect(response?.headers.get('x-middleware-next')).toBe('1');
      expect(mocks.resolveSession).not.toHaveBeenCalled();
      expect(mocks.guard).toHaveBeenCalledWith(expect.anything(), {
        prefixBase: 'proxy:docs-app:api',
      });
    });

    it('keeps the request limits on a sign-out', async () => {
      mocks.guard.mockResolvedValue(new NextResponse(null, { status: 429 }));
      expect((await send('/api/auth/logout'))?.status).toBe(429);
    });

    it.each(['/api/auth/logout/all', '/api/v1/auth/me'])(
      'still needs a usable session for %s',
      async (path) => {
        expect((await send(path))?.status).toBe(503);
        expect(mocks.resolveSession).toHaveBeenCalledOnce();
      }
    );
  });
});
