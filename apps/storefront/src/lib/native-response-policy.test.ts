import { describe, expect, it } from 'vitest';
import config, {
  ALIAS_REDIRECT_VARY,
  classifyMachinePath,
  isAliasMachinePath,
  STOREFRONT_MOUNT_ISOLATION,
} from '../../start-bridge.config';

const DOC_NAV_HEADERS = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document',
};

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
    expect(config.mounts).toEqual({
      rootHosts: [
        'store.tuturuuu.com',
        'storefront.tutur3u.com',
        'localhost:7822',
        '127.0.0.1:7822',
      ],
      mountHosts: [],
      isolation: STOREFRONT_MOUNT_ISOLATION,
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

  it.each(['/assets/client.js', '/robots.txt'])(
    'preserves caching on GET/HEAD %s and stays private on mutations',
    async (path) => {
      const ok = await decorate(path, {
        'Cache-Control': 'public, max-age=60',
      });
      expect(ok.headers.get('Cache-Control')).toBe('public, max-age=60');
      const post = await decorate(
        path,
        { 'Cache-Control': 'public, max-age=60' },
        'POST'
      );
      expect(post.headers.get('Cache-Control')).toBe('private, no-store');
    }
  );

  const sandbox = "default-src 'self'; sandbox allow-scripts";
  it('preserves central sandbox CSP unchanged on webgl assets', async () => {
    const response = await decorate(
      '/api/v1/workspaces/ws/external-projects/assets/asset/webgl/game.js',
      { 'Content-Security-Policy': sandbox }
    );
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
  ])(
    'redirects GET document navigation on %s with full Vary selectors',
    async (host) => {
      const wrapResponse = config.wrapResponse;
      if (!wrapResponse) throw new Error('Response policy is required');
      const response = await wrapResponse(
        new Response('Not Found', { status: 404 }),
        {
          request: new Request(
            `https://${host}/shop/orders?tag=a&tag=b&next=%2Fdemo`,
            { headers: DOC_NAV_HEADERS }
          ),
          env: {},
        }
      );
      expect(response.status).toBe(307);
      expect(response.headers.get('Location')).toBe(
        'https://store.tuturuuu.com/shop/orders?tag=a&tag=b&next=%2Fdemo'
      );
      expect(response.headers.get('Vary')).toBe(
        `${ALIAS_REDIRECT_VARY}, Cookie`
      );
      expect(await response.text()).toBe('');
    }
  );

  it('redirects navigate mode even when Sec-Fetch-Dest is missing (permitted by strict document-navigation policy)', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/demo?tag=a', {
          headers: {
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'Sec-Fetch-Mode': 'navigate',
          },
        }),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com/demo?tag=a'
    );
  });

  it('preserves a bare ? on alias redirects', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/demo?', {
          headers: DOC_NAV_HEADERS,
        }),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com/demo?'
    );
  });

  it('keeps protocol-relative alias paths on the canonical origin', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request(
          'https://stores.tuturuuu.com//evil.example/path?x=1',
          { headers: DOC_NAV_HEADERS }
        ),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com//evil.example/path?x=1'
    );
  });

  it('redirects HEAD document requests on alias hosts', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/demo?tag=a', {
          method: 'HEAD',
          headers: DOC_NAV_HEADERS,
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
            headers: DOC_NAV_HEADERS,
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
    '/api.',
    '/api..',
    '/api./build-info',
    '/en/api.',
    '/en/api/build-info',
    '/vi/api/build-info',
    '/api/build-info?tag=a',
    '/%61pi/x',
    '/%2561pi/build-info',
    '/en/%2561pi/build-info',
    '/vi/%2561pi/build-info',
    '/%2Fapi/x',
    '/%252fapi/x',
    '/%5capi/x',
    '/api%5Cbuild-info',
    '/%5Cevil.com',
    '/api%00',
    '/./api/build-info',
    '/../api/build-info',
    '/assets/app.js',
    '/assets./app.js',
    '/%61ssets/app.js',
    '/%2561ssets/app.js',
    '/favicon.ico',
    '/robots.txt',
    '/robots.txt.',
    '/%72obots.txt',
    '/sitemap.xml',
    '/en/robots.txt',
    '/vi/sitemap.xml',
    '/.well-known/security.txt',
    '/%2ewell-known/security.txt',
    '/_serverFn/action',
    '/%5fserverFn/action',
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
    '/%ZZ',
  ])(
    'does not redirect machine or encoded path %s on alias hosts',
    async (path) => {
      const wrapResponse = config.wrapResponse;
      if (!wrapResponse) throw new Error('Response policy is required');
      const response = await wrapResponse(
        new Response('Not Found', { status: 404 }),
        {
          request: new Request(`https://stores.tuturuuu.com${path}`, {
            headers: DOC_NAV_HEADERS,
          }),
          env: {},
        }
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('Location')).toBeNull();
    }
  );

  it('rejects raw dot segments and redirects normalized /b', async () => {
    expect(isAliasMachinePath('/a/../b')).toBe(true);
    expect(isAliasMachinePath('/./api/build-info')).toBe(true);
    expect(isAliasMachinePath('/../api/build-info')).toBe(true);
    expect(classifyMachinePath('/a/../b', ['/api'])).toBe(true);

    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/a/../b', {
          headers: DOC_NAV_HEADERS,
        }),
        env: {},
      }
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://store.tuturuuu.com/b'
    );
  });

  it('does not redirect synthetic publicAssets entries on alias hosts', async () => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const publicAssets = new Set(['/robots.txt', '/custom-manifest.json']);
    for (const path of [
      '/custom-manifest.json',
      '/custom-manifest.json.',
      '/%63ustom-manifest.json',
    ]) {
      const response = await wrapResponse(
        new Response('Not Found', { status: 404 }),
        {
          request: new Request(`https://stores.tuturuuu.com${path}`, {
            headers: DOC_NAV_HEADERS,
          }),
          env: {},
          publicAssets,
        }
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('Location')).toBeNull();
    }
  });

  it.each([
    [
      'HTML Accept without Fetch Metadata (strict document navigation)',
      { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
    ],
    [
      'navigate/document without Accept (strict document navigation)',
      { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' },
    ],
    ['fetch with Accept application/json', { Accept: 'application/json' }],
    [
      'Accept preferring JSON over HTML',
      {
        ...DOC_NAV_HEADERS,
        Accept: 'application/json;q=0.9, text/html;q=0.5',
      },
    ],
    [
      'wildcard Accept without explicit HTML',
      { ...DOC_NAV_HEADERS, Accept: '*/*' },
    ],
    ['missing Accept without Fetch Metadata', {}],
    [
      'Sec-Fetch-Mode cors even with HTML Accept',
      { Accept: 'text/html', 'Sec-Fetch-Mode': 'cors' },
    ],
    [
      'Sec-Fetch-Dest empty even with navigate mode',
      {
        Accept: 'text/html',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'empty',
      },
    ],
    ['Purpose prefetch', { ...DOC_NAV_HEADERS, Purpose: 'prefetch' }],
    [
      'Sec-Purpose prefetch',
      { ...DOC_NAV_HEADERS, 'Sec-Purpose': 'prefetch;prerender' },
    ],
    [
      'XHR X-Requested-With',
      { ...DOC_NAV_HEADERS, 'X-Requested-With': 'XMLHttpRequest' },
    ],
    ['RSC header request', { ...DOC_NAV_HEADERS, RSC: '1' }],
    [
      'Next-Action header request',
      { ...DOC_NAV_HEADERS, 'Next-Action': 'action-123' },
    ],
    [
      'RSC Accept text/x-component',
      { ...DOC_NAV_HEADERS, Accept: 'text/x-component, text/html;q=0.5' },
    ],
    ['serverFn header request', { ...DOC_NAV_HEADERS, 'x-tsr-serverfn': '1' }],
  ])('does not redirect %s', async (_label, headers) => {
    const wrapResponse = config.wrapResponse;
    if (!wrapResponse) throw new Error('Response policy is required');
    const response = await wrapResponse(
      new Response('Not Found', { status: 404 }),
      {
        request: new Request('https://stores.tuturuuu.com/demo', { headers }),
        env: {},
      }
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Location')).toBeNull();
  });

  it('wires STOREFRONT_MOUNT_ISOLATION into bridge mounts for handler-level cookie scoping', () => {
    expect(config.mounts?.isolation).toBe(STOREFRONT_MOUNT_ISOLATION);
    expect(STOREFRONT_MOUNT_ISOLATION.ownedCookies).toEqual(['NEXT_LOCALE']);
  });
});
