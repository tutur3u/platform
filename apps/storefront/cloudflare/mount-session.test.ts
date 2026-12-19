// @vitest-environment node

import { readFileSync } from 'node:fs';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  consumeVerifyTokenRequest: vi.fn(async () => null),
  guardApiProxyRequest: vi.fn(async () => null),
  refreshAppSessionForRequest: vi.fn(),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
}));

vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual<typeof import('@tuturuuu/auth/proxy')>(
    '@tuturuuu/auth/proxy'
  )),
  consumeVerifyTokenRequest: (
    ...args: Parameters<typeof mocks.consumeVerifyTokenRequest>
  ) => mocks.consumeVerifyTokenRequest(...args),
  refreshAppSessionForRequest: (
    ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
  ) => mocks.refreshAppSessionForRequest(...args),
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

const sessionPayload = {
  access_token: 'access-jwt',
  refresh_token: 'refresh-secret',
  provider_token: 'provider-secret',
  provider_refresh_token: 'provider-refresh-secret',
  token_type: 'bearer',
  user: { id: 'shopper' },
};

const rawSessionCookie = `base64-${Buffer.from(
  JSON.stringify(sessionPayload)
).toString('base64url')}`;

const requestCookies = [
  'NEXT_LOCALE=en',
  'other_app_cookie=apex-foreign-secret',
  '__Host-ttr_session=opaque-central-session',
  `sb-abc-auth-token=${rawSessionCookie}`,
].join('; ');

function decodeSession(cookie: string) {
  return JSON.parse(
    Buffer.from(cookie.replace(/^base64-/u, ''), 'base64url').toString('utf8')
  ) as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.clearAllMocks();
});

async function storefrontHandler() {
  vi.stubEnv('VITE_STOREFRONT_NATIVE_PROFILE', 'production');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  const config = (await import('../start-bridge.config')).default;
  const { proxy } = await import('../src/proxy');
  const env = {
    ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
    INTERNAL_WEB_API_ORIGIN: 'https://tuturuuu.com',
    INVENTORY_APP_URL: 'https://inventory.tuturuuu.com',
  };
  const worker = { waitUntil: vi.fn() };
  const seenPageCookies: Array<string | null> = [];
  const upstreamRequests: Request[] = [];
  const page = vi.fn(async (request: Request) => {
    seenPageCookies.push(request.headers.get('cookie'));
    const response = new Response('page');
    response.headers.append('set-cookie', 'sb-abc-auth-token=rotated; Path=/');
    response.headers.append('set-cookie', 'NEXT_LOCALE=vi; Path=/');
    response.headers.append(
      'set-cookie',
      'unrelated_app_cookie=leak; Path=/; Secure'
    );
    response.headers.append(
      'set-cookie',
      '__Host-ttr_session=app-written; Path=/; Secure; HttpOnly'
    );
    return response;
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      upstreamRequests.push(req);
      const response = new Response('inventory');
      response.headers.append('set-cookie', 'inventory_internal=leak; Path=/');
      response.headers.append('set-cookie', 'NEXT_LOCALE=vi; Path=/');
      return response;
    }
  );
  const mounts = {
    app: 'storefront',
    rootHosts: ['storefront.tuturuuu.com'],
    mountHosts: ['tuturuuu.com'],
    basePath: '/storefront',
    ...config.mounts,
  };
  const handler = createBridgeHandler<typeof env, typeof worker>({
    mounts,
    proxy,
    start: { fetch: page },
    apiOrigin: config.apiOrigin,
    centralApiOrigin: () => 'https://tuturuuu.com',
    assets: (bindings) => bindings.ASSETS,
  });
  const send = async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('cookie')) headers.set('cookie', requestCookies);
    const req = new Request(url, { ...init, headers });
    const response = await handler(req, env, worker);
    return config.wrapResponse
      ? config.wrapResponse(response, { request: req, env, mounts })
      : response;
  };
  return { send, seenPageCookies, upstreamRequests };
}

describe('Storefront session and cookie isolation on the apex mount', () => {
  it('worker.ts applies the app config mounts this test uses', () => {
    const source = readFileSync(
      new URL('./worker.ts', import.meta.url),
      'utf8'
    );
    expect(source).toMatch(
      /basePath: '\/storefront',\s+\.\.\.appConfig\.mounts,/u
    );
    expect(source).not.toMatch(/\bisolation\b/u);
  });

  it('isolates mounted page requests and scopes Set-Cookie writes', async () => {
    mocks.refreshAppSessionForRequest.mockImplementation(async (req) => {
      const requestHeaders = new Headers(req.headers);
      requestHeaders.set('authorization', 'Bearer minted-page-token');
      return {
        ok: true,
        refreshed: false,
        claims: { sub: 'shopper' },
        requestHeaders,
        response: NextResponse.next({ request: { headers: requestHeaders } }),
      };
    });
    const { send, seenPageCookies } = await storefrontHandler();
    const response = await send('https://tuturuuu.com/storefront/demo/orders');
    expect(await response.text()).toBe('page');
    const cookies = new Map(
      (seenPageCookies[0] ?? '').split('; ').map((pair) => {
        const equals = pair.indexOf('=');
        return [pair.slice(0, equals), pair.slice(equals + 1)] as const;
      })
    );
    expect(cookies.get('NEXT_LOCALE')).toBe('en');
    // Foreign apex cookies and first-party session never reach the mounted app.
    expect(cookies.has('other_app_cookie')).toBe(false);
    expect(cookies.has('__Host-ttr_session')).toBe(false);
    const session = decodeSession(cookies.get('sb-abc-auth-token') ?? '');
    expect(session.access_token).toBe('access-jwt');
    expect(session.refresh_token).toBe('');
    expect(session).not.toHaveProperty('provider_token');
    expect(session).not.toHaveProperty('provider_refresh_token');
    // Only owned NEXT_LOCALE survives, host-only and scoped to /storefront.
    const setCookies = response.headers.getSetCookie();
    const written = setCookies.join('\n');
    expect(written).not.toMatch(/sb-abc-auth-token/u);
    expect(written).not.toMatch(/__Host-ttr_session/u);
    expect(written).not.toMatch(/unrelated_app_cookie/u);
    expect(setCookies).toContain('NEXT_LOCALE=vi; Path=/storefront; Secure');
  });

  it('leaves the session unchanged on its own host', async () => {
    mocks.refreshAppSessionForRequest.mockImplementation(async (req) => {
      const requestHeaders = new Headers(req.headers);
      return {
        ok: true,
        refreshed: false,
        claims: { sub: 'shopper' },
        requestHeaders,
        response: NextResponse.next({ request: { headers: requestHeaders } }),
      };
    });
    const { send, seenPageCookies } = await storefrontHandler();
    const response = await send('https://store.tuturuuu.com/demo/orders');
    expect(await response.text()).toBe('page');
    expect(seenPageCookies[0]).toBe(requestCookies);
    expect(response.headers.getSetCookie()).toEqual(
      expect.arrayContaining([
        'sb-abc-auth-token=rotated; Path=/',
        '__Host-ttr_session=app-written; Path=/; Secure; HttpOnly',
      ])
    );
  });

  it('forwards only the proxy-minted bearer to Inventory with no Cookie and drops upstream Path=/ Set-Cookie', async () => {
    mocks.refreshAppSessionForRequest.mockImplementation(async (req) => {
      // Proxy must drop foreign cookies and client-supplied Authorization first.
      expect(req.headers.get('cookie') ?? '').not.toContain('other_app_cookie');
      expect(req.headers.get('authorization')).toBeNull();
      const requestHeaders = new Headers(req.headers);
      requestHeaders.set('authorization', 'Bearer minted-inventory-token');
      return {
        ok: true,
        refreshed: false,
        claims: { sub: 'shopper' },
        requestHeaders,
        response: NextResponse.next({ request: { headers: requestHeaders } }),
      };
    });
    const { send, upstreamRequests } = await storefrontHandler();
    const response = await send(
      'https://tuturuuu.com/storefront/api/v1/inventory/storefronts/demo/checkouts',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer client-spoofed',
          origin: 'https://tuturuuu.com',
          'sec-fetch-site': 'same-origin',
        },
        body: '{}',
      }
    );
    expect(await response.text()).toBe('inventory');
    expect(upstreamRequests).toHaveLength(1);
    const upstream = upstreamRequests[0]!;
    expect(upstream.url).toBe(
      'https://inventory.tuturuuu.com/api/v1/inventory/storefronts/demo/checkouts'
    );
    expect(upstream.headers.get('authorization')).toBe(
      'Bearer minted-inventory-token'
    );
    expect(upstream.headers.get('cookie')).toBeNull();
    const setCookies = response.headers.getSetCookie();
    expect(setCookies.join('\n')).not.toContain('inventory_internal');
    expect(setCookies).toContain('NEXT_LOCALE=vi; Path=/storefront; Secure');
  });

  it('strips both Cookie and client-supplied Authorization on signed-out mounted Inventory calls', async () => {
    const { send, upstreamRequests } = await storefrontHandler();
    const response = await send(
      'https://tuturuuu.com/storefront/api/v1/inventory/storefronts/demo',
      {
        headers: {
          authorization: 'Bearer client-spoofed',
          cookie: 'NEXT_LOCALE=en; other_app_cookie=apex-foreign-secret',
        },
      }
    );
    expect(await response.text()).toBe('inventory');
    expect(upstreamRequests).toHaveLength(1);
    const upstream = upstreamRequests[0]!;
    expect(upstream.headers.get('cookie')).toBeNull();
    expect(upstream.headers.get('authorization')).toBeNull();
  });

  it('never redirects POST or machine paths on legacy alias hosts', async () => {
    const { send } = await storefrontHandler();
    const post = await send('https://stores.tuturuuu.com/demo/orders', {
      method: 'POST',
      body: '{}',
    });
    expect(post.status).toBe(404);
    expect(post.headers.get('location')).toBeNull();

    for (const path of [
      '/api/build-info',
      '/assets/app.js',
      '/favicon.ico',
      '/robots.txt',
      '/sitemap.xml',
      '/.well-known/security.txt',
    ]) {
      const res = await send(`https://stores.tuturuuu.com${path}`);
      expect(res.status).toBe(404);
      expect(res.headers.get('location')).toBeNull();
    }
  });
});
