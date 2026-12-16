import { withHstsResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { describe, expect, it } from 'vitest';
import { cmsRendererDeploymentProfile } from '../cloudflare/deployment-profile';
import fixture from '../fixtures/first-site.json';
import { CMS_RENDERER_OPS_HOST, type CmsRendererBuildInfo } from './build-info';
import { assertProductionMode } from './production-mode';
import { cacheRequest, type Environment, serve } from './worker';

const environment: Environment = {
  CMS_SITES: JSON.stringify({
    'first.invalid': {
      id: 'site-one',
      workspaceId: '00000000-0000-4000-8000-000000000001',
      defaultLocale: 'vi',
      edgeCache: true,
    },
  }),
  CMS_PURGE_RATE_LIMITER: { limit: async () => ({ success: true }) },
  CMS_DELIVERY_ORIGIN: 'https://delivery.invalid',
  CMS_HTML_CACHE_GENERATION: '11111111-1111-4111-8111-111111111111',
  CMS_PURGE_TOKENS: JSON.stringify({
    'site-one': 'a'.repeat(64),
    'site-two': 'b'.repeat(64),
  }),
};
function harness(renderInit: ResponseInit = {}) {
  const items = new Map<string, Response>();
  const purgeKeys: string[] = [];
  const testEnvironment: Environment = {
    ...environment,
    CMS_PURGE_RATE_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        purgeKeys.push(key);
        return { success: true };
      },
    },
  };
  let version = '11111111-1111-4111-8111-111111111111';
  let renders = 0;
  let deliveryStatus = 200;
  let cacheUnavailable = false;
  const cache = {
    match: async (request: RequestInfo | URL) => {
      if (cacheUnavailable) throw new Error('cache unavailable');
      return items.get(new Request(request).url)?.clone();
    },
    put: async (request: RequestInfo | URL, response: Response) => {
      items.set(new Request(request).url, response.clone());
    },
    delete: async (request: RequestInfo | URL) =>
      items.delete(new Request(request).url),
  };
  const delivery: typeof fetch = async () => {
    if (deliveryStatus !== 200)
      return new Response(null, { status: deliveryStatus });
    return Response.json({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      collections: [
        {
          entries: [
            {
              id: 'home-id',
              status: 'published',
              slug: 'home',
              title: 'First site',
              publishedPageVersion: {
                id: version,
                schema_version: 1,
                blocks: fixture,
              },
            },
            {
              id: 'en-id',
              status: 'published',
              slug: 'en',
              title: 'First site English',
              publishedPageVersion: {
                id: version,
                schema_version: 1,
                blocks: fixture,
              },
            },
            {
              id: 'draft-id',
              status: 'published',
              slug: 'draft',
              title: 'Draft',
              publishedPageVersion: null,
            },
          ],
        },
      ],
    });
  };
  return {
    run: (path: string, init?: RequestInit, env = testEnvironment) =>
      serve(new Request(`https://first.invalid${path}`, init), env, {
        cache,
        fetch: delivery,
        render: async (_request, page) => {
          renders++;
          return new Response(`<html>${page.title}</html>`, {
            headers: { 'Content-Type': 'text/html' },
            ...renderInit,
          });
        },
      }),
    nextVersion: () => {
      version = '22222222-2222-4222-8222-222222222222';
    },
    setDeliveryStatus: (status: number) => {
      deliveryStatus = status;
    },
    failCache: () => {
      cacheUnavailable = true;
    },
    renders: () => renders,
    cacheKeys: () => [...items.keys()],
    cacheEntries: () => [...items.entries()],
    purgeKeys: () => purgeKeys,
    environment: testEnvironment,
  };
}
const ineligibleResponses: ResponseInit[] = [
  { status: 503 },
  { status: 302 },
  { status: 206 },
  { headers: { 'content-type': 'application/json' } },
  { headers: { 'content-type': 'text/html', 'cache-control': 'private' } },
  { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } },
  { headers: { 'content-type': 'text/html', 'set-cookie': 'fixture=1' } },
  { headers: { 'content-type': 'text/html', vary: 'Accept-Language' } },
  {
    headers: {
      'content-type': 'text/html',
      'cache-control': 'public, max-age=1',
    },
  },
  {
    headers: {
      'content-type': 'text/html',
      'content-security-policy': "script-src 'nonce-fixture'",
    },
  },
];

describe('tenant published renderer', () => {
  it('refuses non-production startup before loading the server handler', () => {
    expect(() => assertProductionMode('production')).not.toThrow();
    for (const mode of [undefined, '', 'development', 'test']) {
      expect(() => assertProductionMode(mode)).toThrow(
        'production server bundle'
      );
    }
  });
  it('caches a snapshot and renders a newly published version separately', async () => {
    const h = harness();
    expect(await (await h.run('/')).text()).toContain('First site');
    await h.run('/');
    expect(h.renders()).toBe(1);
    h.nextVersion();
    await h.run('/');
    expect(h.renders()).toBe(2);
  });
  it('bypasses the cache by default and with an invalid generation', async () => {
    const h = harness();
    for (const generation of [undefined, 'invalid']) {
      const env = { ...h.environment, CMS_HTML_CACHE_GENERATION: generation };
      const response = await h.run('/', undefined, env);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-cms-html-cache')).toBe('bypass');
    }
    const noOptIn = {
      ...h.environment,
      CMS_SITES: JSON.stringify({
        'first.invalid': {
          id: 'site-one',
          workspaceId: '00000000-0000-4000-8000-000000000001',
          defaultLocale: 'vi',
        },
      }),
    };
    expect(
      (await h.run('/', undefined, noOptIn)).headers.get('x-cms-html-cache')
    ).toBe('bypass');
    expect(h.cacheKeys()).toEqual([]);
  });

  it('stops serving a warm snapshot when public delivery revokes it or fails', async () => {
    const h = harness();
    await h.run('/');
    for (const status of [404, 409, 503]) {
      h.setDeliveryStatus(status);
      const response = await h.run('/');
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(h.renders()).toBe(1);
  });

  it('falls back to rendering when the cache is unavailable', async () => {
    const h = harness();
    h.failCache();
    const response = await h.run('/');
    expect(response.status).toBe(200);
    expect(response.headers.get('x-cms-html-cache')).toBe('bypass');
    expect(h.cacheKeys()).toEqual([]);
  });

  it('does not read or populate HTML cache for sensitive and variant requests', async () => {
    const h = harness();
    await h.run('/');
    const variants: HeadersInit[] = [
      { authorization: 'Bearer fixture' },
      { cookie: 'session=fixture' },
      { 'x-preview-mode': '1' },
      { 'if-none-match': '"fixture"' },
      { range: 'bytes=0-1' },
      { accept: 'application/json' },
    ];
    for (const headers of variants) {
      expect(
        (await h.run('/', { headers })).headers.get('x-cms-html-cache')
      ).toBe('bypass');
    }
    expect((await h.run('/?preview=1')).headers.get('x-cms-html-cache')).toBe(
      'bypass'
    );
    expect((await h.run('/')).headers.get('x-cms-html-cache')).toBe('hit');
    expect(h.cacheKeys()).toHaveLength(2);
  });

  it.each(ineligibleResponses)(
    'skips ineligible render responses %j',
    async (init) => {
      const h = harness(init);
      const first = await h.run('/');
      expect(first.headers.get('cache-control')).toBe('no-store');
      expect((await h.run('/')).headers.get('x-cms-html-cache')).toBe('miss');
      expect(h.renders()).toBe(2);
      expect(h.cacheKeys()).toHaveLength(1);
    }
  );

  it('uses a 30-second edge TTL and never populates HTML from HEAD', async () => {
    const h = harness();
    expect((await h.run('/', { method: 'HEAD' })).body).toBeNull();
    expect(h.cacheKeys()).toHaveLength(1);
    expect((await h.run('/')).headers.get('cache-control')).toBe('no-store');
    const cached = h
      .cacheEntries()
      .find(([key]) => new URL(key).pathname === '/__cms/cache');
    expect(cached?.[1].headers.get('cache-control')).toBe(
      'public, max-age=30, s-maxage=30'
    );
    const head = await h.run('/', { method: 'HEAD' });
    expect(head.body).toBeNull();
    expect(head.headers.get('x-cms-html-cache')).toBe('hit');
    expect(h.renders()).toBe(2);
    expect(
      (
        await h.run('/', undefined, {
          ...h.environment,
          CMS_HTML_CACHE_GENERATION: '22222222-2222-4222-8222-222222222222',
        })
      ).headers.get('x-cms-html-cache')
    ).toBe('miss');
  });

  it('supports the second locale and excludes draft pages', async () => {
    const h = harness();
    expect((await h.run('/en')).headers.get('content-language')).toBe('en');
    expect((await h.run('/draft')).status).toBe(404);
    expect((await h.run('/missing')).status).toBe(404);
    expect(
      (await h.run('/', undefined, { ...environment, CMS_SITES: '{}' })).status
    ).toBe(404);
  });
  it('requires purge authorization and invalidates the workspace namespace', async () => {
    const h = harness();
    await h.run('/');
    const body = JSON.stringify({ scope: 'workspace' });
    expect((await h.run('/__cms/purge', { method: 'POST', body })).status).toBe(
      401
    );
    expect(
      (
        await h.run('/__cms/purge', {
          method: 'POST',
          body,
          headers: {
            authorization: `Bearer ${'a'.repeat(64)}`,
            'content-type': 'application/json',
          },
        })
      ).status
    ).toBe(204);
    await h.run('/');
    expect(h.renders()).toBe(2);
  });
  it('binds purge authorization and workspace to the request host', async () => {
    const h = harness();
    const env = {
      ...h.environment,
      CMS_SITES: JSON.stringify({
        'first.invalid': {
          id: 'site-two',
          workspaceId: '00000000-0000-4000-8000-000000000002',
          defaultLocale: 'vi',
          edgeCache: true,
        },
      }),
    };
    const body = JSON.stringify({ scope: 'workspace' });
    const tokenA = `Bearer ${'a'.repeat(64)}`;
    const tokenB = `Bearer ${'b'.repeat(64)}`;
    expect(
      (
        await h.run(
          '/__cms/purge',
          {
            method: 'POST',
            body,
            headers: {
              authorization: tokenA,
              'x-site-id': 'site-one',
              'x-workspace-id': '00000000-0000-4000-8000-000000000001',
            },
          },
          env
        )
      ).status
    ).toBe(401);
    expect(
      (
        await h.run(
          '/__cms/purge',
          {
            method: 'POST',
            body,
            headers: {
              authorization: tokenB,
              'content-type': 'application/json',
            },
          },
          env
        )
      ).status
    ).toBe(204);
    const epochKey = h
      .cacheKeys()
      .find((key) => new URL(key).pathname === '/__cms/cache-epoch');
    expect(epochKey && new URL(epochKey).searchParams.get('site')).toBe(
      'site-two'
    );
    expect(epochKey && new URL(epochKey).searchParams.get('workspaceId')).toBe(
      '00000000-0000-4000-8000-000000000002'
    );
    expect(h.purgeKeys()).toEqual(['cms-purge:site-two']);
    const legacy = {
      ...environment,
      CMS_PURGE_TOKENS: undefined,
      CMS_PURGE_TOKEN: 'a'.repeat(64),
    };
    expect(
      (
        await h.run(
          '/__cms/purge',
          { method: 'POST', body, headers: { authorization: tokenA } },
          legacy
        )
      ).status
    ).toBe(401);
  });
  it('does not share cache identities between sites or locales', () => {
    const input = {
      origin: 'https://first.invalid',
      site: 'a',
      path: '/',
      locale: 'vi',
      version: 'v1',
      workspaceId: '00000000-0000-4000-8000-000000000001',
      epoch: 'initial-test-epoch',
    };
    expect(cacheRequest(input).url).not.toBe(
      cacheRequest({ ...input, site: 'b' }).url
    );
    for (const variant of [
      { locale: 'en' },
      { path: '/en' },
      { origin: 'https://second.invalid' },
      { workspaceId: '00000000-0000-4000-8000-000000000002' },
    ]) {
      expect(cacheRequest(input).url).not.toBe(
        cacheRequest({ ...input, ...variant }).url
      );
    }
  });
});

describe('operational host split and tenant isolation', () => {
  const buildInfo: CmsRendererBuildInfo = {
    appName: 'cms-renderer',
    commitHash: 'a'.repeat(40),
    shortCommitHash: 'aaaaaaa',
    builtAt: '2026-12-16T10:00:00.000Z',
    environment: 'production',
    refName: 'main',
  };

  function call(
    url: string,
    init?: RequestInit,
    env: Environment = environment
  ) {
    let deliveryCalls = 0;
    let renderCalls = 0;
    let cacheCalls = 0;
    let assetCalls = 0;
    const responsePromise = serve(
      new Request(url, init),
      {
        ...env,
        ASSETS: {
          fetch: async () => {
            assetCalls += 1;
            return new Response('asset');
          },
        },
      },
      {
        buildInfo,
        cache: {
          match: async () => {
            cacheCalls += 1;
            return undefined;
          },
          put: async () => {
            cacheCalls += 1;
          },
          delete: async () => {
            cacheCalls += 1;
            return false;
          },
        },
        fetch: async () => {
          deliveryCalls += 1;
          return new Response(null, { status: 404 });
        },
        render: async () => {
          renderCalls += 1;
          return new Response('<html>tenant</html>', {
            headers: { 'Content-Type': 'text/html' },
          });
        },
      }
    );
    return responsePromise.then((response) => ({
      response,
      counts: { deliveryCalls, renderCalls, cacheCalls, assetCalls },
    }));
  }

  it('selects staging and production Worker names and rejects unknown profiles', () => {
    expect(cmsRendererDeploymentProfile()).toEqual({
      profile: 'staging',
      name: 'tuturuuu-cms-renderer-staging',
    });
    expect(cmsRendererDeploymentProfile('production')).toEqual({
      profile: 'production',
      name: 'tuturuuu-cms-renderer',
    });
    expect(() => cmsRendererDeploymentProfile('preview')).toThrow(
      'Unknown CMS renderer native profile'
    );
  });

  it('serves /api/build-info only on cms-renderer.tuturuuu.com without touching tenant state', async () => {
    for (const host of [
      CMS_RENDERER_OPS_HOST,
      CMS_RENDERER_OPS_HOST.toUpperCase(),
    ]) {
      const { response, counts } = await call(
        `https://${host}/api/build-info`,
        undefined,
        { CMS_SITES: 'not-json' }
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(response.headers.get('cache-control')).toBe('no-store, max-age=0');
      expect(response.headers.get('x-robots-tag')).toBe(
        'noindex, nofollow, nosnippet'
      );
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await response.json()).toEqual(buildInfo);
      expect(counts).toEqual({
        deliveryCalls: 0,
        renderCalls: 0,
        cacheCalls: 0,
        assetCalls: 0,
      });
    }

    const head = await call(
      `https://${CMS_RENDERER_OPS_HOST}/api/build-info`,
      { method: 'HEAD' },
      {}
    );
    expect(head.response.status).toBe(200);
    expect(head.response.body).toBeNull();

    const options = await call(
      `https://${CMS_RENDERER_OPS_HOST}/api/build-info`,
      { method: 'OPTIONS' },
      {}
    );
    expect(options.response.status).toBe(204);
    expect(options.response.headers.get('allow')).toBe('GET, HEAD, OPTIONS');

    const post = await call(
      `https://${CMS_RENDERER_OPS_HOST}/api/build-info`,
      { method: 'POST' },
      {}
    );
    expect(post.response.status).toBe(405);
    expect(post.response.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
  });

  it('returns 404 on every other path on the operational host and never renders tenant pages or runs purge', async () => {
    const poisonedEnv: Environment = {
      ...environment,
      CMS_SITES: JSON.stringify({
        [CMS_RENDERER_OPS_HOST]: {
          id: 'site-one',
          workspaceId: '00000000-0000-4000-8000-000000000001',
          defaultLocale: 'en',
        },
      }),
    };
    const cases: [string, RequestInit?][] = [
      ['/'],
      ['/en'],
      ['/home'],
      ['/api/build-info/'],
      ['/api/build-info/extra'],
      ['/%61pi/build-info'],
      ['/assets/app.js'],
      ['/__cms/cache'],
      ['/__cms/purge'],
      [
        '/__cms/purge',
        {
          method: 'POST',
          body: JSON.stringify({ scope: 'workspace' }),
          headers: {
            authorization: `Bearer ${'a'.repeat(64)}`,
            'content-type': 'application/json',
          },
        },
      ],
    ];
    for (const [path, init] of cases) {
      const { response, counts } = await call(
        `https://${CMS_RENDERER_OPS_HOST}${path}`,
        init,
        poisonedEnv
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('x-robots-tag')).toBe(
        'noindex, nofollow, nosnippet'
      );
      expect(counts).toEqual({
        deliveryCalls: 0,
        renderCalls: 0,
        cacheCalls: 0,
        assetCalls: 0,
      });
    }
  });

  it('never serves build-info behavior on a tenant host', async () => {
    const { response, counts } = await call(
      'https://first.invalid/api/build-info'
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type') ?? '').not.toContain('json');
    expect(await response.text()).not.toContain(buildInfo.commitHash);
    expect(counts.deliveryCalls).toBe(1);
    expect(counts.renderCalls).toBe(0);
  });

  it('rejects tuturuuu.com, trailing-dot ops host, and any CMS_SITES binding to reserved platform hosts', async () => {
    for (const url of [
      'https://tuturuuu.com/',
      'https://tuturuuu.com/cms-renderer',
      'https://tuturuuu.com/api/build-info',
      'https://cms-renderer.tuturuuu.com./api/build-info',
      'https://tenant.tuturuuu.com/',
      'https://tenant.tutur3u.com/',
    ]) {
      const { response, counts } = await call(url);
      expect(response.status).toBe(404);
      expect(counts).toEqual({
        deliveryCalls: 0,
        renderCalls: 0,
        cacheCalls: 0,
        assetCalls: 0,
      });
    }

    for (const reservedHost of [
      CMS_RENDERER_OPS_HOST,
      `${CMS_RENDERER_OPS_HOST}.`,
      'CMS-RENDERER.TUTURUUU.COM',
      'tuturuuu.com',
      'sub.tuturuuu.com',
      'tutur3u.com',
      'sub.tutur3u.com',
    ]) {
      const { response, counts } = await call(
        'https://first.invalid/',
        undefined,
        {
          ...environment,
          CMS_SITES: JSON.stringify({
            'first.invalid': {
              id: 'site-one',
              workspaceId: '00000000-0000-4000-8000-000000000001',
              defaultLocale: 'vi',
            },
            [reservedHost]: {
              id: 'site-two',
              workspaceId: '00000000-0000-4000-8000-000000000002',
              defaultLocale: 'en',
            },
          }),
        }
      );
      expect(response.status).toBe(503);
      expect(counts.deliveryCalls).toBe(0);
      expect(counts.renderCalls).toBe(0);
    }
  });

  it('applies HSTS via withHstsResponsePolicy on both 200 build-info and 404 operational paths', async () => {
    const wrapped = withHstsResponsePolicy(serve);
    const deps = {
      buildInfo,
      cache: {
        match: async () => undefined,
        put: async () => {},
        delete: async () => false,
      },
      fetch: async () => new Response(null, { status: 404 }),
      render: async () => new Response('<html></html>'),
    };
    const ok = await wrapped(
      new Request(`https://${CMS_RENDERER_OPS_HOST}/api/build-info`),
      {},
      deps
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('strict-transport-security')).toBe(
      'max-age=63072000'
    );
    const missing = await wrapped(
      new Request(`https://${CMS_RENDERER_OPS_HOST}/`),
      {},
      deps
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get('strict-transport-security')).toBe(
      'max-age=63072000'
    );
  });
});
