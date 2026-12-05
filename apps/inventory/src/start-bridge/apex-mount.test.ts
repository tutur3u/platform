// @vitest-environment node
import { assertMountIsolationConfig } from '@tuturuuu/start-bridge/mount-isolation';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { defaultProxyMatches } from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import type { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import appConfig from '../../start-bridge.config';
import { proxy, config as proxyConfig } from '../proxy';

const base = '/inventory';
const mounts = { app: 'inventory', ...appConfig.mounts };
const SESSION = 'sb-fixture-auth-token';
const COOKIES = [
  'NEXT_LOCALE=en',
  'sidebar-behavior=collapsed',
  'tuturuuu_app_session=app-token',
  'tuturuuu_web_app_session=web-token',
  'other_app=private',
].join('; ');

function fixture() {
  const seen: Array<string | null> = [];
  const start = vi.fn(async () => new Response('page'));
  const forwardApi = vi.fn(async () => new Response('api'));
  const handle = createBridgeHandler({
    mounts,
    start: { fetch: start },
    proxy: async (request: NextRequest, event: unknown) => {
      seen.push(request.headers.get('cookie'));
      return proxy(request, event as never);
    },
    matches: createProxyMatcher(proxyConfig.matcher, defaultProxyMatches),
    assets: () => ({ fetch: async () => new Response('asset') }),
    forwardApi,
    centralApiOrigin: () => 'https://tuturuuu.com',
  });
  return {
    seen,
    call: (url: string, cookie = COOKIES) =>
      handle(new Request(url, { headers: { cookie } }), {}, { waitUntil() {} }),
  };
}

function setCookieNames(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.slice(0, value.indexOf('=')).trim());
}

describe('inventory apex mount cookies', () => {
  it('admits the subdomain root and only the exact /inventory mount', () => {
    expect(
      resolveAppBase(new URL('https://inventory.tuturuuu.com/'), mounts)?.mode
    ).toBe('root');
    expect(
      resolveAppBase(new URL(`https://tuturuuu.com${base}/x`), mounts)
    ).toEqual({ mode: 'mounted', basePath: base });
    for (const path of ['/', '/finance', `${base}-other`])
      expect(
        resolveAppBase(new URL(`https://tuturuuu.com${path}`), mounts)
      ).toBeNull();
  });

  it('owns no session cookie on the mount', () => {
    expect(mounts.isolation?.ownedCookies).toContain('NEXT_LOCALE');
    expect(() =>
      assertMountIsolationConfig(mounts.isolation ?? { ownedCookies: [] })
    ).not.toThrow();
  });

  it('scopes its locale cookie to the mount and never touches the central session', async () => {
    const f = fixture();
    const response = await f.call(
      `https://tuturuuu.com${base}/vi/dashboard`,
      `${COOKIES}; ${SESSION}=not-a-session`
    );
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
      `${base}/dashboard`
    );
    // App code sees only its own cookies, never other apps' or the per-app
    // session cookies the root session replaces.
    expect(f.seen[0]).toBe('NEXT_LOCALE=en; sidebar-behavior=collapsed');
    const cookies = response.headers.getSetCookie();
    expect(setCookieNames(response)).toEqual(['NEXT_LOCALE']);
    expect(cookies[0]).toMatch(/^NEXT_LOCALE=vi;/u);
    expect(cookies[0]).toContain(`Path=${base}`);
    expect(cookies[0]).not.toMatch(/domain=/iu);
    expect(cookies[0]).not.toMatch(/path=\/(?:;|$)/iu);
    expect(cookies[0]).toContain('Secure');
  });

  it('sends a signed-out mounted page to its own login without writing cookies', async () => {
    const f = fixture();
    const response = await f.call(
      `https://tuturuuu.com${base}/dashboard`,
      `${COOKIES}; ${SESSION}=not-a-session`
    );
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.status).toBeLessThan(400);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe('https://tuturuuu.com');
    expect(location.pathname.startsWith(`${base}/`)).toBe(true);
    for (const name of setCookieNames(response)) {
      expect(name).not.toMatch(/^(?:sb-|tuturuuu_|__Host-ttr_session)/u);
    }
  });

  it('keeps subdomain cookies at the host root', async () => {
    const f = fixture();
    const response = await f.call(
      'https://inventory.tuturuuu.com/vi/dashboard'
    );
    expect(f.seen[0]).toBe(COOKIES);
    const locale = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('NEXT_LOCALE='));
    expect(locale).toMatch(/Path=\/(?:;|$)/u);
  });
});
