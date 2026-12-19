import { describe, expect, it } from 'vitest';
import config from '../../start-bridge.config';

function decorate(path: string, headers: HeadersInit = {}, method = 'GET') {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Native response policy is required');
  return wrapResponse(new Response('body', { headers }), {
    request: new Request(`https://store.tuturuuu.com${path}`, { method }),
    env: {},
  });
}

describe('native root response policy', () => {
  it('rejects apex mounts and unknown hosts in the bridge configuration', () => {
    // The default (staging) build also answers the loopback E2E host;
    // cloudflare/e2e-serve.test.ts pins the production host policy.
    expect(config.mounts).toEqual({
      rootHosts: [
        'store.tuturuuu.com',
        'storefront.tutur3u.com',
        'localhost:7822',
        '127.0.0.1:7822',
      ],
      mountHosts: [],
      unknownHost: 'reject',
    });
  });
  it.each(['/', '/vi', '/api/private', '/api/file.json', '/_fn/query'])(
    'protects %s',
    async (path) => {
      const result = await decorate(path);
      expect(result.headers.get('Content-Security-Policy')).toBe(
        "frame-ancestors 'none'"
      );
      expect(result.headers.get('X-Frame-Options')).toBe('DENY');
      expect(result.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(result.headers.get('Referrer-Policy')).toBe(
        'strict-origin-when-cross-origin'
      );
      expect(result.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(result.headers.get('Cache-Control')).toBe('private, no-store');
      expect(result.headers.get('Vary')).toBe('Cookie');
      expect(await result.text()).toBe('body');
    }
  );
  it('retains other CSP directives while denying framing', async () => {
    const result = await decorate('/', {
      'Content-Security-Policy': "default-src 'self'; frame-ancestors *",
    });
    expect(result.headers.get('Content-Security-Policy')).toBe(
      "default-src 'self'; frame-ancestors 'none'"
    );
  });
  it('overrides upstream public caching and merges existing variation', async () => {
    const result = await decorate('/api/public', {
      'Cache-Control': 'public, max-age=60',
      Vary: 'Accept-Encoding',
    });
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(result.headers.get('Vary')).toBe('Accept-Encoding, Cookie');
  });
  it('does not duplicate Cookie variation', async () => {
    expect(
      (await decorate('/', { Vary: 'Accept, cookie' })).headers.get('Vary')
    ).toBe('Accept, cookie');
  });
  it.each([
    ['GET', '/assets/client.js'],
    ['HEAD', '/assets/client.js'],
    ['GET', '/robots.txt'],
    ['HEAD', '/robots.txt'],
  ])('preserves static caching for %s %s', async (method, path) => {
    const result = await decorate(
      path,
      {
        'Cache-Control': 'public, max-age=3600',
      },
      method
    );
    expect(result.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(result.headers.get('Vary')).toBeNull();
  });
});

it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
  'forces private caching on %s asset paths',
  async (method) => {
    for (const path of ['/assets/client.js', '/robots.txt']) {
      const result = await decorate(
        path,
        { 'Cache-Control': 'public, max-age=3600' },
        method
      );
      expect(result.headers.get('Cache-Control')).toBe('private, no-store');
      expect(result.headers.get('Vary')).toBe('Cookie');
    }
  }
);

describe('sandboxed uploaded WebGL documents', () => {
  const sandbox = "sandbox allow-scripts; default-src 'none'";
  it.each([
    '/api/v1/workspaces/ws/external-projects/assets/asset/webgl',
    '/api/v1/workspaces/ws/external-projects/assets/asset/webgl/game.js',
  ])('preserves central sandbox CSP unchanged on %s', async (path) => {
    const response = await decorate(path, {
      'Content-Security-Policy': sandbox,
    });
    expect(response.headers.get('Content-Security-Policy')).toBe(sandbox);
    expect(response.headers.has('X-Frame-Options')).toBe(false);
  });
  it('denies framing on a neighbouring path', async () => {
    const response = await decorate(
      '/api/v1/workspaces/ws/external-projects/assets/asset/webgl-other/game.js',
      { 'Content-Security-Policy': sandbox }
    );
    expect(response.headers.get('Content-Security-Policy')).toBe(
      `${sandbox}; frame-ancestors 'none'`
    );
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });
});

describe('Storefront production redirect aliases', () => {
  it.each([
    'storefront.tuturuuu.com',
    'stores.tuturuuu.com',
    'storefronts.tuturuuu.com',
  ])('redirects %s without serving app content', async (host) => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request(
          `https://${host}/shop/orders?tag=a&tag=b&next=%2Fdemo`
        ),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com/shop/orders?tag=a&tag=b&next=%2Fdemo'
    );
    expect(await response.text()).toBe('');
  });
});

it('keeps protocol-relative alias paths on the canonical origin', async () => {
  const wrapResponse = config.wrapResponse;
  if (!wrapResponse) throw new Error('Response policy is required');
  const response = await wrapResponse(
    new Response('Not Found', { status: 404 }),
    {
      request: new Request(
        'https://stores.tuturuuu.com//evil.example/path?x=1'
      ),
      env: {},
    }
  );
  expect(response.headers.get('Location')).toBe(
    'https://store.tuturuuu.com//evil.example/path?x=1'
  );
});

describe('Storefront alias redirect restrictions and mounted cookie scoping', () => {
  it('redirects HEAD document requests on alias hosts', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/demo?tag=a', {
          method: 'HEAD',
        }),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com/demo?tag=a'
    );
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'does not redirect %s requests on alias hosts',
    async (method) => {
      const wrapResponse = config.wrapResponse;
      if (!wrapResponse) throw new Error('Response policy is required');
      const response = await wrapResponse(
        new Response('Not Found', { status: 404 }),
        {
          request: new Request('https://stores.tuturuuu.com/demo/orders', {
            method,
          }),
          env: {},
        }
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('Location')).toBeNull();
    }
  );

  it.each([
    '/api',
    '/api/build-info?tag=a',
    '/assets/app.js',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
    '/en/robots.txt',
    '/vi/sitemap.xml',
    '/.well-known/security.txt',
    '/_serverFn/action',
    '/_fn/query',
    '/_next/static/chunk.js',
    '/_rum/ping',
    '/auth/callback',
    '/verify-token',
    '/apple-app-site-association',
    '/media/logo.png',
    '/serwist/sw.js',
    '/offline.html',
    '/site.webmanifest',
    '//api/build-info',
    '//assets/app.js',
  ])('does not redirect machine path %s on alias hosts', async (path) => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request(`https://stores.tuturuuu.com${path}`),
        env: {},
      }
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Location')).toBeNull();
  });

  it('drops unowned Path=/ Set-Cookie and scopes NEXT_LOCALE on mounted responses', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const upstream = new Response('ok');
    upstream.headers.append('set-cookie', 'inventory_internal=leak; Path=/');
    upstream.headers.append('set-cookie', 'NEXT_LOCALE=vi; Path=/');
    const response = await wrapResponse(upstream, {
      request: new Request('https://tuturuuu.com/storefront/demo'),
      env: {},
      mounts: {
        app: 'storefront',
        rootHosts: ['store.tuturuuu.com'],
        mountHosts: ['tuturuuu.com'],
        basePath: '/storefront',
      },
    });
    expect(response.headers.getSetCookie()).toEqual([
      'NEXT_LOCALE=vi; Path=/storefront; Secure',
    ]);
  });
});
