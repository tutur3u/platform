// @vitest-environment node
import { assertMountIsolationConfig } from '@tuturuuu/start-bridge/mount-isolation';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { defaultProxyMatches } from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import type { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

// The production profile is the one that admits tuturuuu.com/pay; the config
// reads its root host once at import.
vi.hoisted(() => {
  process.env.VITE_PAY_NATIVE_ROOT_HOST = 'pay.tuturuuu.com';
});

const { default: appConfig } = await import('../../start-bridge.config');
const { proxy, config: proxyConfig } = await import('../proxy');

const base = '/pay';
const mounts = { app: 'pay', ...appConfig.mounts };
const SESSION = 'sb-fixture-auth-token';
const COOKIES = [
  'NEXT_LOCALE=en',
  'tuturuuu_app_session=app-token',
  'tuturuuu_web_app_session=web-token',
  'other_app=private',
].join('; ');

function fixture() {
  const seen: Array<string | null> = [];
  const handle = createBridgeHandler({
    mounts,
    start: { fetch: async () => new Response('page') },
    proxy: async (request: NextRequest, event: unknown) => {
      seen.push(request.headers.get('cookie'));
      return proxy(request, event as never);
    },
    matches: createProxyMatcher(proxyConfig.matcher, defaultProxyMatches),
    assets: () => ({ fetch: async () => new Response('asset') }),
    forwardApi: async () => new Response('api'),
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

describe('pay apex mount cookies', () => {
  it('admits the production subdomain and only the exact /pay mount', () => {
    expect(
      resolveAppBase(new URL('https://pay.tuturuuu.com/'), mounts)?.mode
    ).toBe('root');
    expect(
      resolveAppBase(new URL(`https://tuturuuu.com${base}/x`), mounts)
    ).toEqual({ mode: 'mounted', basePath: base });
    for (const path of ['/', '/payments', `${base}-other`])
      expect(
        resolveAppBase(new URL(`https://tuturuuu.com${path}`), mounts)
      ).toBeNull();
  });

  it('owns only its locale cookie on the mount', () => {
    expect(mounts.isolation?.ownedCookies).toEqual(['NEXT_LOCALE']);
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
    expect(f.seen[0]).toBe('NEXT_LOCALE=en');
    const cookies = response.headers.getSetCookie();
    expect(setCookieNames(response)).toEqual(['NEXT_LOCALE']);
    expect(cookies[0]).toMatch(/^NEXT_LOCALE=vi;/u);
    expect(cookies[0]).toContain(`Path=${base}`);
    expect(cookies[0]).not.toMatch(/domain=/iu);
    expect(cookies[0]).not.toMatch(/path=\/(?:;|$)/iu);
    expect(cookies[0]).toContain('Secure');
  });

  it('sends a signed-out mounted page to central login without session writes', async () => {
    const f = fixture();
    const response = await f.call(
      `https://tuturuuu.com${base}/dashboard`,
      `${COOKIES}; ${SESSION}=not-a-session`
    );
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.status).toBeLessThan(400);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe('https://tuturuuu.com');
    for (const name of setCookieNames(response)) {
      expect(name).not.toMatch(/^(?:sb-|tuturuuu_|__Host-ttr_session)/u);
    }
    const returnUrl = location.searchParams.get('returnUrl');
    if (returnUrl) {
      expect(new URL(returnUrl).pathname).toBe(`${base}/verify-token`);
    }
  });

  it('keeps subdomain cookies at the host root', async () => {
    const f = fixture();
    const response = await f.call('https://pay.tuturuuu.com/vi/dashboard');
    expect(f.seen[0]).toBe(COOKIES);
    const locale = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('NEXT_LOCALE='));
    expect(locale).toMatch(/Path=\/(?:;|$)/u);
  });
});
