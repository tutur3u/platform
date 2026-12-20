import { describe, expect, it, vi } from 'vitest';
import { handleSubdomainRedirect, subdomainApp } from './subdomain-redirect';

const HSTS = 'max-age=63072000';
const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function setup(app: string, status?: string) {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(`app ${request.method} ${new URL(request.url).pathname}`, {
        status: 200,
      })
  );
  const key = app.replace(/-/gu, '_').toUpperCase();
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: app,
      [`APP_${key}`]: { fetch },
      ...(status === undefined
        ? {}
        : { [`${key}_LEGACY_REDIRECT_STATUS`]: status }),
    },
  };
}

describe('D213 strict canonical subdomain redirect engine (G6)', () => {
  describe.each([
    ['playground', '/playground'],
    ['research', '/research'],
    ['pay', '/pay'],
    ['chat', '/chat'],
    ['cms', '/cms'],
  ])('%s -> %s', (app, base) => {
    const origin = `https://${app}.tuturuuu.com`;

    it.each([
      ['GET root', 'GET', '/', ''],
      ['HEAD root', 'HEAD', '/', ''],
      ['nested path', 'GET', '/dashboard', '/dashboard'],
      ['trailing slash collapsed', 'GET', '/dashboard/', '/dashboard'],
      [
        'repeated trailing slashes collapsed',
        'GET',
        '/dashboard///',
        '/dashboard',
      ],
      [
        'leading repeated slashes collapsed',
        'GET',
        '//dashboard/',
        '/dashboard',
      ],
      ['bare /en preserved', 'GET', '/en', '/en'],
      ['/en/ trailing slash collapsed', 'GET', '/en/', '/en'],
      ['/en/x/ preserved and slash collapsed', 'GET', '/en/x/', '/en/x'],
      ['/vi/x/ preserved and slash collapsed', 'GET', '/vi/x/', '/vi/x'],
      [
        'query preserved byte-for-byte with trailing slash collapse',
        'GET',
        '/en/x/?q=a%2Fb&q=2&space=a%20b&plus=a+b&flag&empty=',
        '/en/x?q=a%2Fb&q=2&space=a%20b&plus=a+b&flag&empty=',
      ],
      [
        'bare question mark preserved byte-for-byte',
        'GET',
        '/en/x/?',
        '/en/x?',
      ],
      [
        'root query preserved byte-for-byte',
        'HEAD',
        '/?q=a%2Fb&q=2&space=a%20b',
        '?q=a%2Fb&q=2&space=a%20b',
      ],
    ] as const)(
      'redirects %s in one hop',
      async (_name, method, path, expectedSuffix) => {
        const { env, fetch } = setup(app, '307');
        const response = await handleSubdomainRedirect(
          new Request(`${origin}${path}`, { method, headers: DOC_NAV }),
          env
        );
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe(
          `https://tuturuuu.com${base}${expectedSuffix}`
        );
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('strict-transport-security')).toBe(HSTS);
        expect(response.headers.get('vary')).toBe(
          'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest, Upgrade'
        );
        expect(await response.text()).toBe('');
        expect(fetch).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['POST navigation', 'POST', DOC_NAV, 'body'],
      ['PUT navigation', 'PUT', DOC_NAV, 'body'],
      ['PATCH navigation', 'PATCH', DOC_NAV, 'body'],
      ['DELETE navigation', 'DELETE', DOC_NAV, undefined],
      ['OPTIONS navigation', 'OPTIONS', DOC_NAV, undefined],
      [
        'fetch with Accept JSON',
        'GET',
        { ...DOC_NAV, accept: 'application/json' },
        undefined,
      ],
      [
        'Accept JSON q > HTML q',
        'GET',
        { ...DOC_NAV, accept: 'text/html;q=0.4, application/json;q=0.9' },
        undefined,
      ],
      [
        'Accept JSON q == HTML q tie',
        'GET',
        { ...DOC_NAV, accept: 'text/html;q=0.8, application/json;q=0.8' },
        undefined,
      ],
      [
        'Accept HTML q=0',
        'GET',
        { ...DOC_NAV, accept: 'text/html;q=0, */*;q=0.9' },
        undefined,
      ],
      ['Accept wildcard only', 'GET', { ...DOC_NAV, accept: '*/*' }, undefined],
      [
        'Accept RSC preferred over HTML',
        'GET',
        { ...DOC_NAV, accept: 'text/x-component, text/html;q=0.2' },
        undefined,
      ],
      [
        'missing Accept',
        'GET',
        { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
        undefined,
      ],
      [
        'missing Sec-Fetch-Mode (HTML only)',
        'GET',
        { accept: 'text/html' },
        undefined,
      ],
      [
        'Sec-Fetch-Mode cors',
        'GET',
        { ...DOC_NAV, 'sec-fetch-mode': 'cors' },
        undefined,
      ],
      [
        'Sec-Fetch-Mode no-cors',
        'GET',
        { ...DOC_NAV, 'sec-fetch-mode': 'no-cors' },
        undefined,
      ],
      [
        'Sec-Fetch-Mode same-origin',
        'GET',
        { ...DOC_NAV, 'sec-fetch-mode': 'same-origin' },
        undefined,
      ],
      [
        'Sec-Fetch-Dest empty',
        'GET',
        { ...DOC_NAV, 'sec-fetch-dest': 'empty' },
        undefined,
      ],
      [
        'Sec-Fetch-Dest iframe',
        'GET',
        { ...DOC_NAV, 'sec-fetch-dest': 'iframe' },
        undefined,
      ],
      [
        'Sec-Purpose prefetch',
        'GET',
        { ...DOC_NAV, 'sec-purpose': 'prefetch' },
        undefined,
      ],
      [
        'Sec-Purpose prefetch;prerender',
        'GET',
        { ...DOC_NAV, 'sec-purpose': 'prefetch;prerender' },
        undefined,
      ],
      [
        'Purpose prefetch',
        'GET',
        { ...DOC_NAV, purpose: 'prefetch' },
        undefined,
      ],
      ['X-Moz prefetch', 'GET', { ...DOC_NAV, 'x-moz': 'prefetch' }, undefined],
      [
        'Next-Router-Prefetch',
        'GET',
        { ...DOC_NAV, 'next-router-prefetch': '1' },
        undefined,
      ],
      [
        'Upgrade websocket',
        'GET',
        { ...DOC_NAV, upgrade: 'websocket' },
        undefined,
      ],
    ] as const)('never redirects %s', async (_name, method, headers, body) => {
      const { env, fetch } = setup(app, '307');
      const request = new Request(`${origin}/en/x/`, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
      });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    });

    it.each([
      '/api/build-info',
      '/en/api/build-info',
      '/vi/api/build-info',
      '//api/build-info',
      '/assets/app.js',
      '/.well-known/apple-app-site-association',
      '/_fn/action',
      '/_serverFn/action',
      '/_next/data/page.json',
      '/_rum',
      '/auth/callback',
      '/verify-token?token=fixture',
      '/en/verify-token?token=fixture',
      '/vi/verify-token?token=fixture',
      '/apple-app-site-association',
      '/media/logo.png',
      '/robots.txt',
      '/favicon.ico',
      '/en/favicon.ico',
      '/vi/favicon.ico',
      '//favicon.ico',
      '/API/build-info',
      '/EN/API/build-info',
      '/_SERVERFN/action',
      '/FAVICON.ICO',
      '/SITEMAP.XML',
      '/sitemap.xml',
      '/en/sitemap.xml',
      '/vi/sitemap.xml',
      '//sitemap.xml',
      '/serwist/sw.js',
      '/offline.html',
      '/site.webmanifest',
    ])('passes machine path %s through unchanged', async (path) => {
      const { env, fetch } = setup(app, '307');
      const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    });
  });

  it.each([
    [
      'mismatched Host header',
      'https://pay.tuturuuu.com/en/x/',
      { ...DOC_NAV, host: 'evil.example' },
      400,
    ],
    [
      'cross-app Host header',
      'https://pay.tuturuuu.com/en/x/',
      { ...DOC_NAV, host: 'admin.tuturuuu.com' },
      400,
    ],
    [
      'Host header with userinfo',
      'https://pay.tuturuuu.com/en/x/',
      { ...DOC_NAV, host: 'pay.tuturuuu.com@evil.example' },
      400,
    ],
    [
      'Host header with wrong port',
      'https://pay.tuturuuu.com/en/x/',
      { ...DOC_NAV, host: 'pay.tuturuuu.com:8443' },
      400,
    ],
    [
      'Host header with comma injection',
      'https://pay.tuturuuu.com/en/x/',
      { ...DOC_NAV, host: 'pay.tuturuuu.com, evil.example' },
      400,
    ],
    [
      'URL with non-default port',
      'https://pay.tuturuuu.com:8443/en/x/',
      DOC_NAV,
      404,
    ],
    ['foreign URL host', 'https://evil.example/en/x/', DOC_NAV, 404],
    [
      'suffix spoof URL host',
      'https://pay.tuturuuu.com.evil.example/en/x/',
      DOC_NAV,
      404,
    ],
    [
      'nested subdomain URL host',
      'https://a.pay.tuturuuu.com/en/x/',
      DOC_NAV,
      404,
    ],
  ] as const)(
    'refuses hostile host input: %s',
    async (_name, href, headers, status) => {
      const { env, fetch } = setup('pay', '307');
      const response = await handleSubdomainRedirect(
        new Request(href, { headers }),
        env
      );
      expect(response.status).toBe(status);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('rejects URLs carrying userinfo in subdomainApp', () => {
    const { env } = setup('pay', '307');
    expect(
      subdomainApp(new URL('https://user:pass@pay.tuturuuu.com/en/x/'), env)
    ).toBeNull();
  });

  it('ignores hostile X-Forwarded-Host and accepts matching case-insensitive Host', async () => {
    const { env, fetch } = setup('pay', '307');
    const response = await handleSubdomainRedirect(
      new Request('https://pay.tuturuuu.com/en/dashboard/?q=1', {
        headers: {
          ...DOC_NAV,
          host: 'PAY.TUTURUUU.COM:443',
          'x-forwarded-host': 'evil.example',
        },
      }),
      env
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/pay/en/dashboard?q=1'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('also blocks JSON, prefetch, favicon.ico and sitemap.xml on legacy non-strict apps', async () => {
    const { env, fetch } = setup('finance');
    for (const [path, headers] of [
      [
        '/dashboard',
        { 'sec-fetch-mode': 'navigate', accept: 'application/json' },
      ],
      ['/dashboard', { accept: 'text/html;q=0.4, application/json;q=0.9' }],
      ['/dashboard', { ...DOC_NAV, 'sec-fetch-dest': 'empty' }],
      ['/dashboard', { ...DOC_NAV, 'sec-purpose': 'prefetch' }],
      ['/favicon.ico', DOC_NAV],
      ['/sitemap.xml', DOC_NAV],
      ['//api/build-info', DOC_NAV],
    ] as const) {
      const request = new Request(`https://finance.tuturuuu.com${path}`, {
        headers,
      });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('location'), path).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(7);
  });

  it('exempts Research /login per-app callback path', async () => {
    const { env, fetch } = setup('research', '307');
    for (const path of ['/login', '/en/login', '/vi/login?next=%2Fresearch']) {
      const request = new Request(`https://research.tuturuuu.com${path}`, {
        headers: DOC_NAV,
      });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('location'), path).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
