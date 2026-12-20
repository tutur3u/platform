import { describe, expect, it, vi } from 'vitest';
import {
  isOneOriginNavigation,
  STRICT_NAVIGATION_VARY_HEADER,
} from '../../../packages/utils/src/one-origin-routing';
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

describe('Strict canonical subdomain redirect engine', () => {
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
      ['distinct double-slash path preserved', 'GET', '//a', '//a'],
      [
        'distinct double-slash path trailing slash collapsed',
        'GET',
        '//a/',
        '//a',
      ],
      ['distinct single-slash path', 'GET', '/a', '/a'],
      ['prefix lookalike /apix is document', 'GET', '/apix', '/apix'],
      [
        'prefix hyphenated /api-docs/ is document',
        'GET',
        '/api-docs/',
        '/api-docs',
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
          STRICT_NAVIGATION_VARY_HEADER
        );
        for (const selector of [
          'Accept',
          'Sec-Fetch-Mode',
          'Sec-Fetch-Dest',
          'Sec-Fetch-Site',
          'Sec-Fetch-User',
          'Purpose',
          'Sec-Purpose',
          'X-Purpose',
          'X-Moz',
          'X-Requested-With',
          'RSC',
          'Next-Action',
          'Next-Router-Prefetch',
          'Next-Router-State-Tree',
          'X-Middleware-Prefetch',
          'X-TSR-ServerFn',
          'X-Start-Server-Fn',
          'Upgrade',
        ]) {
          expect(response.headers.get('vary')).toContain(selector);
        }
        expect(await response.text()).toBe('');
        expect(fetch).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['HTML-only without Fetch Metadata', { accept: 'text/html' }],
      [
        'HTML preferred over wildcard without Fetch Metadata',
        { accept: 'text/html;q=0.9, */*;q=0.8' },
      ],
      [
        'HTML preferred over JSON without Fetch Metadata',
        { accept: 'text/html;q=0.9, application/json;q=0.4' },
      ],
      [
        'Sec-Fetch-Mode navigate without Sec-Fetch-Dest',
        { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
      ],
      [
        'empty X-Requested-With with document headers',
        { ...DOC_NAV, 'x-requested-with': '   ' },
      ],
    ] as const)('admits %s as document navigation', async (_name, headers) => {
      const { env, fetch } = setup(app, '307');
      const response = await handleSubdomainRedirect(
        new Request(`${origin}/en/x/`, { headers }),
        env
      );
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com${base}/en/x`
      );
      expect(fetch).not.toHaveBeenCalled();
    });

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
        'Accept HTML q == wildcard tie',
        'GET',
        { accept: 'text/html;q=0.8, */*;q=0.8' },
        undefined,
      ],
      [
        'Accept HTML q == wildcard tie with JSON q=0',
        'GET',
        { accept: 'text/html;q=0.8, application/json;q=0, */*;q=0.8' },
        undefined,
      ],
      [
        'Accept wildcard > HTML with JSON q=0',
        'GET',
        { accept: 'text/html;q=0.5, application/json;q=0, */*;q=0.8' },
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
        'Accept text/x-component present with HTML',
        'GET',
        { ...DOC_NAV, accept: 'text/html, text/x-component;q=0.2' },
        undefined,
      ],
      [
        'missing Accept',
        'GET',
        { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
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
        'Sec-Fetch-Dest document without Sec-Fetch-Mode',
        'GET',
        { 'sec-fetch-dest': 'document', accept: 'text/html' },
        undefined,
      ],
      [
        'Sec-Fetch-Site without Sec-Fetch-Mode',
        'GET',
        { 'sec-fetch-site': 'same-origin', accept: 'text/html' },
        undefined,
      ],
      [
        'Sec-Fetch-User without Sec-Fetch-Mode',
        'GET',
        { 'sec-fetch-user': '?1', accept: 'text/html' },
        undefined,
      ],
      [
        'X-Requested-With XMLHttpRequest',
        'GET',
        { ...DOC_NAV, 'x-requested-with': 'XMLHttpRequest' },
        undefined,
      ],
      ['RSC header', 'GET', { ...DOC_NAV, rsc: '1' }, undefined],
      [
        'Next-Action header',
        'GET',
        { ...DOC_NAV, 'next-action': 'act_1' },
        undefined,
      ],
      [
        'Next-Router-State-Tree header',
        'GET',
        { ...DOC_NAV, 'next-router-state-tree': '%5B%22%22%5D' },
        undefined,
      ],
      [
        'X-TSR-ServerFn header',
        'GET',
        { ...DOC_NAV, 'x-tsr-serverfn': '1' },
        undefined,
      ],
      [
        'X-Start-Server-Fn header',
        'GET',
        { ...DOC_NAV, 'x-start-server-fn': '1' },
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
        'X-Middleware-Prefetch',
        'GET',
        { ...DOC_NAV, 'x-middleware-prefetch': '1' },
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
      expect(response.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    });

    it.each([
      '/api',
      '/api/',
      '/api.',
      '/api.json',
      '/en/api.',
      '/api/build-info',
      '/en/api/build-info',
      '/vi/api/build-info',
      '//api/build-info',
      '/API/build-info',
      '/EN/API/build-info',
      '/%61pi/x',
      '/%61pi/build-info',
      '/en/%61pi/build-info',
      '/%2Fapi',
      '/api./x',
      '/%5Cevil.com',
      '/api%2Fbuild-info',
      '/api%5Cbuild-info',
      '/api%252Fbuild-info',
      '/api%00',
      '/dashboard%2Fsecret',
      '/dashboard%5Csecret',
      '/dashboard%252Fsecret',
      '/%2561pi/x',
      '/%2563heckout/polar',
      '/dashboard/%2578',
      '/dashboard%00',
      '/bad%ZZpath',
      '/assets/app.js',
      '/.well-known/apple-app-site-association',
      '/_fn/action',
      '/_serverFn/action',
      '/_SERVERFN/action',
      '/_next/data/page.json',
      '/_rum',
      '/auth/callback',
      '/verify-token?token=fixture',
      '/en/verify-token?token=fixture',
      '/vi/verify-token?token=fixture',
      '/apple-app-site-association',
      '/media/logo.png',
      '/robots.txt',
      '/en/robots.txt',
      '/favicon.ico',
      '/en/favicon.ico',
      '/vi/favicon.ico',
      '//favicon.ico',
      '/FAVICON.ICO',
      '/sitemap.xml',
      '/en/sitemap.xml',
      '/vi/sitemap.xml',
      '//sitemap.xml',
      '/SITEMAP.XML',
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

    it.each([
      '/a/%2e%2e/dashboard',
      '/%2e%2e/dashboard',
      '/a/../dashboard',
      '/a/./dashboard',
      '/en/a/%2e%2e/dashboard',
      '/a\\dashboard',
    ])(
      'fails closed on raw unnormalized target %s when a runtime preserves raw targets',
      async (rawPath) => {
        const { env, fetch } = setup(app, '307');
        const request = new Request(`${origin}/dashboard`, {
          headers: DOC_NAV,
        });
        Object.defineProperty(request, 'url', {
          value: `${origin}${rawPath}`,
          configurable: true,
          enumerable: true,
        });
        const response = await handleSubdomainRedirect(request, env);
        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      }
    );

    it.each([undefined, '307', '301'] as const)(
      'answers 503 with no Location (never 302) when binding is absent (status=%s)',
      async (configuredStatus) => {
        const env: Record<string, string> = {
          SUBDOMAIN_REDIRECT_APPS: app,
          ...(configuredStatus === undefined
            ? {}
            : {
                [`${app.toUpperCase()}_LEGACY_REDIRECT_STATUS`]:
                  configuredStatus,
              }),
        };
        const response = await handleSubdomainRedirect(
          new Request(`${origin}/en/x/`, { headers: DOC_NAV }),
          env
        );
        expect(response.status).toBe(503);
        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('strict-transport-security')).toBe(HSTS);
      }
    );

    it('merges STRICT_NAVIGATION_VARY into pass-through responses without dropping upstream Vary or altering Vary: *', async () => {
      const makeEnv = (upstreamResponse: () => Response) => ({
        SUBDOMAIN_REDIRECT_APPS: app,
        [`${app.toUpperCase()}_LEGACY_REDIRECT_STATUS`]: '307',
        [`APP_${app.toUpperCase()}`]: {
          fetch: vi.fn(async () => upstreamResponse()),
        },
      });
      const rscRequest = () =>
        new Request(`${origin}/en/x/`, {
          headers: { ...DOC_NAV, rsc: '1' },
        });

      // 1. Pass-through with no Vary gets the full STRICT_NAVIGATION_VARY set.
      const noVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => new Response('ok', { status: 200 }))
      );
      expect(noVary.status).toBe(200);
      expect(noVary.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);

      // 2. Pass-through with existing Vary keeps its tokens plus the full set (case-insensitive de-dup).
      const withVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(
          () =>
            new Response('ok', {
              status: 200,
              headers: { Vary: 'Origin, accept-encoding, accept' },
            })
        )
      );
      const mergedTokens = (withVary.headers.get('vary') ?? '')
        .split(',')
        .map((t) => t.trim());
      expect(mergedTokens.slice(0, 3)).toEqual([
        'Origin',
        'accept-encoding',
        'accept',
      ]);
      const mergedLower = mergedTokens.map((t) => t.toLowerCase());
      expect(new Set(mergedLower).size).toBe(mergedLower.length);
      for (const selector of STRICT_NAVIGATION_VARY_HEADER.split(',').map((t) =>
        t.trim().toLowerCase()
      )) {
        expect(mergedLower).toContain(selector);
      }

      // 3. Pass-through with Vary: * preserves * unchanged.
      const starVary = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(
          () =>
            new Response('ok', {
              status: 200,
              headers: { Vary: '*' },
            })
        )
      );
      expect(starVary.headers.get('vary')).toBe('*');

      // 4. Immutable upstream responses (Response.redirect) are cloned safely.
      const immutable = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => Response.redirect('https://tuturuuu.com/other', 307))
      );
      expect(immutable.status).toBe(307);
      expect(immutable.headers.get('location')).toBe(
        'https://tuturuuu.com/other'
      );
      expect(immutable.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);

      // 5. Multiple Set-Cookie headers are preserved without collapsing.
      const multiCookie = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => {
          const headers = new Headers();
          headers.append('Set-Cookie', 'a=1; Path=/; HttpOnly');
          headers.append('Set-Cookie', 'b=2; Path=/; Secure');
          return new Response('ok', { status: 200, headers });
        })
      );
      expect(multiCookie.headers.getSetCookie()).toEqual([
        'a=1; Path=/; HttpOnly',
        'b=2; Path=/; Secure',
      ]);
      expect(multiCookie.headers.get('vary')).toBe(
        STRICT_NAVIGATION_VARY_HEADER
      );

      // 6. Streaming bodies pass through incrementally without buffering.
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      const streamed = await handleSubdomainRedirect(
        rscRequest(),
        makeEnv(() => new Response(stream, { status: 200 }))
      );
      expect(streamed.status).toBe(200);
      expect(streamed.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
      const reader = streamed.body!.getReader();
      controller.enqueue(new TextEncoder().encode('chunk-1'));
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toBe('chunk-1');
      controller.enqueue(new TextEncoder().encode('chunk-2'));
      controller.close();
      const second = await reader.read();
      expect(new TextDecoder().decode(second.value)).toBe('chunk-2');
      expect((await reader.read()).done).toBe(true);

      // 7. HEAD, 204, and 304 pass-through responses keep null body + merged Vary.
      for (const [method, status] of [
        ['HEAD', 200],
        ['GET', 204],
        ['GET', 304],
      ] as const) {
        const res = await handleSubdomainRedirect(
          new Request(`${origin}/en/x/`, {
            method,
            headers: { ...DOC_NAV, rsc: '1' },
          }),
          makeEnv(() => new Response(null, { status }))
        );
        expect(res.status).toBe(status);
        expect(res.body).toBeNull();
        expect(res.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
      }

      // 8. Status 101 WebSocket upgrade responses are returned untouched.
      const upgradeResp = {
        status: 101,
        statusText: 'Switching Protocols',
        headers: new Headers({ Upgrade: 'websocket' }),
        body: null,
      } as unknown as Response;
      const ws = await handleSubdomainRedirect(
        new Request(`${origin}/en/x/`, {
          headers: { ...DOC_NAV, upgrade: 'websocket' },
        }),
        makeEnv(() => upgradeResp)
      );
      expect(ws).toBe(upgradeResp);
      expect(ws.status).toBe(101);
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

  it('preserves existing shared predicate behavior for legacy callers', () => {
    const legacyPrefetch = new Request('https://calendar.tuturuuu.com/en/ws', {
      headers: {
        'sec-fetch-mode': 'navigate',
        'sec-purpose': 'prefetch',
        accept: 'text/html',
      },
    });
    expect(isOneOriginNavigation(legacyPrefetch)).toBe(true);
  });

  it('exempts Research /login per-app callback path', async () => {
    const { env, fetch } = setup('research', '307');
    for (const path of [
      '/login',
      '/en/login',
      '/vi/login?next=%2Fresearch',
      '/%6cogin',
    ]) {
      const request = new Request(`https://research.tuturuuu.com${path}`, {
        headers: DOC_NAV,
      });
      const response = await handleSubdomainRedirect(request, env);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('location'), path).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
