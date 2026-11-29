import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import redirectWorker from './subdomain-redirect-worker';
import { createHandler } from './worker';

const MARKETING_ENV = {
  PUBLIC_HOST: 'tuturuuu.com',
  GATEWAY_MARKETING_GROUPS: 'company',
  MARKETING_ORIGIN: 'https://marketing.example',
};
const ABOUT = 'https://tuturuuu.com/about';
const ASSET = 'https://tuturuuu.com/assets/fixture.js';
const SESSION = { cookie: 'sb-x-auth-token=fixture' };
const UPSTREAM_ERROR = 'unpublished upstream diagnostic';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  const entries = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (request: Request) => entries.get(request.url)?.clone()),
    put: vi.fn(async (request: Request, response: Response) => {
      entries.set(request.url, response);
    }),
  };
  const upstream = vi.fn(
    async (_request: Request, _init?: RequestInit): Promise<Response> => {
      throw new Error(UPSTREAM_ERROR);
    }
  );
  vi.stubGlobal('fetch', upstream);
  const work: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => work.push(promise) };
  const handle = createHandler({
    cache: () => cache,
    now: () => 600_000,
    manifest,
  });
  return { cache, upstream, work, ctx, handle };
}

describe('upstream cost per request', () => {
  it.each([
    [
      'mounted app',
      '/tasks',
      'MOUNT_TASKS',
      '',
      'gateway mounted app unreachable',
    ],
    [
      'Vinext family',
      '/api/v1/workspaces',
      'WEB_FAMILY_API_CORE',
      'api-core',
      'gateway family unreachable',
    ],
    [
      'OpenNext family',
      '/changelog',
      'WEB_FAMILY_PUBLIC_DOCS',
      'public-docs',
      'gateway family unreachable',
    ],
    [
      'Web fallback',
      '/unknown-app-fixture',
      'WEB_FAMILY_WEB_REST',
      '',
      'gateway family unreachable',
    ],
  ])(
    'does not retry or fall through when the %s fails',
    async (_name, path, binding, flags, body) => {
      const { handle, upstream, cache, work, ctx } = setup();
      const selected = vi.fn(async (_request: Request) => {
        throw new Error(UPSTREAM_ERROR);
      });
      const fallback = vi.fn(async () => new Response('unexpected fallback'));
      const response = await handle(
        new Request(`https://tuturuuu.com${path}`),
        {
          ...MARKETING_ENV,
          GATEWAY_MOUNTED_PATHS: '/tasks',
          GATEWAY_WEB_FAMILIES: flags,
          WEB_FAMILY_WEB_REST: { fetch: fallback },
          [binding]: { fetch: selected },
        },
        ctx
      );
      expect(response.status).toBe(502);
      expect([...response.headers]).toEqual([
        ['cache-control', 'no-store'],
        ['content-type', 'text/plain'],
      ]);
      expect(await response.text()).toBe(body);
      expect(selected).toHaveBeenCalledTimes(1);
      expect(fallback).toHaveBeenCalledTimes(0);
      expect(upstream).toHaveBeenCalledTimes(0);
      expect(cache.match).toHaveBeenCalledTimes(0);
      expect(cache.put).toHaveBeenCalledTimes(0);
      expect(work).toHaveLength(0);
    }
  );

  it.each([
    ['GET', 1],
    ['HEAD', 1],
    ['POST', 0],
  ])('budget for a failed Marketing %s request', async (method, lookups) => {
    const { handle, upstream, cache, work, ctx } = setup();
    const fallback = vi.fn(async () => new Response('unexpected fallback'));
    const response = await handle(
      new Request(ABOUT, { method }),
      {
        ...MARKETING_ENV,
        WEB_FAMILY_WEB_REST: { fetch: fallback },
      },
      ctx
    );
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('gateway origin unreachable');
    expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request), {
      redirect: 'manual',
    });
    expect(upstream.mock.calls[0]?.[0].method).toBe(method);
    expect(fallback).toHaveBeenCalledTimes(0);
    expect(cache.match).toHaveBeenCalledTimes(lookups);
    expect(cache.put).toHaveBeenCalledTimes(0);
    expect(work).toHaveLength(0);
  });

  it('serves a fresh response without contacting Marketing', async () => {
    const { handle, upstream, cache, work, ctx } = setup();
    cache.match.mockResolvedValueOnce(
      new Response('fresh', {
        headers: { 'x-gateway-stored-at': '599000' },
      })
    );
    const response = await handle(new Request(ABOUT), MARKETING_ENV, ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('fresh');
    expect(response.headers.get('x-gateway-cache')).toBe('HIT');
    expect(cache.match).toHaveBeenCalledTimes(1);
    expect(upstream).toHaveBeenCalledTimes(0);
    expect(cache.put).toHaveBeenCalledTimes(0);
    expect(work).toHaveLength(0);
  });

  it('rejects signed-in Marketing asset POST before cache or origin work', async () => {
    const { handle, upstream, cache, work, ctx } = setup();
    const request = new Request(ASSET, {
      method: 'POST',
      headers: SESSION,
      body: 'fixture',
    });
    const response = await handle(request, MARKETING_ENV, ctx);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    expect(upstream).toHaveBeenCalledTimes(0);
    expect(cache.match).toHaveBeenCalledTimes(0);
    expect(cache.put).toHaveBeenCalledTimes(0);
    expect(work).toHaveLength(0);
  });

  it('shares a warm public Marketing asset across anonymous and signed-in GET/HEAD', async () => {
    const { handle, upstream, cache } = setup();
    upstream.mockResolvedValueOnce(new Response('public asset'));
    const miss = await handle(new Request(ASSET), MARKETING_ENV);
    expect(miss.headers.get('x-gateway-cache')).toBe('MISS');
    expect(await miss.text()).toBe('public asset');

    const setHeader = vi.spyOn(Headers.prototype, 'set');
    const deleteHeader = vi.spyOn(Headers.prototype, 'delete');
    for (const method of ['GET', 'HEAD']) {
      const hit = await handle(
        new Request(ASSET, { method, headers: SESSION }),
        MARKETING_ENV
      );
      expect(hit.headers.get('x-gateway-cache'), method).toBe('HIT');
      expect(await hit.text()).toBe(method === 'GET' ? 'public asset' : '');
      expect(upstream).toHaveBeenCalledTimes(1);
    }
    expect(setHeader).not.toHaveBeenCalledWith('x-gateway-hop', '1');
    expect(deleteHeader).not.toHaveBeenCalledWith('cookie');
    expect(cache.match).toHaveBeenCalledTimes(3);
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it.each(['MISS', 'STALE'])(
    'sends no Cookie on a signed-in Marketing asset %s',
    async (state) => {
      const { handle, upstream, cache, work, ctx } = setup();
      if (state === 'STALE') {
        cache.match.mockResolvedValueOnce(
          new Response('old public asset', {
            headers: { 'x-gateway-stored-at': '1000' },
          })
        );
      }
      upstream.mockResolvedValueOnce(new Response('public asset'));
      const response = await handle(
        new Request(ASSET, { headers: SESSION }),
        MARKETING_ENV,
        ctx
      );
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0]?.[0].headers.get('cookie')).toBeNull();
      expect(response.headers.get('x-gateway-cache')).toBe(state);
      expect(await response.text()).toBe(
        state === 'MISS' ? 'public asset' : 'old public asset'
      );
      expect(work).toHaveLength(1);
      await Promise.all(work);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(cache.match).toHaveBeenCalledTimes(1);
      expect(cache.put).toHaveBeenCalledTimes(1);
    }
  );

  it('bypasses shared Marketing assets when Authorization is present', async () => {
    const { handle, upstream, cache } = setup();
    upstream.mockResolvedValueOnce(new Response('origin asset'));
    const response = await handle(
      new Request(ASSET, {
        headers: { ...SESSION, authorization: 'Bearer fixture' },
      }),
      MARKETING_ENV
    );
    expect(response.headers.get('x-gateway-bypass')).toBe('authorization');
    expect(await response.text()).toBe('origin asset');
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(upstream.mock.calls[0]?.[0].headers.get('authorization')).toBe(
      'Bearer fixture'
    );
    expect(upstream.mock.calls[0]?.[0].headers.get('cookie')).toBeNull();
    expect(cache.match).toHaveBeenCalledTimes(0);
    expect(cache.put).toHaveBeenCalledTimes(0);
  });

  it('serves a signed-in page through Web without Marketing cache work', async () => {
    const { handle, upstream, cache } = setup();
    const web = vi.fn(
      async (_request: Request) => new Response('signed-in page')
    );
    const response = await handle(new Request(ABOUT, { headers: SESSION }), {
      ...MARKETING_ENV,
      WEB_FAMILY_WEB_REST: { fetch: web },
    });
    expect(await response.text()).toBe('signed-in page');
    expect(web).toHaveBeenCalledTimes(1);
    expect(web.mock.calls[0]?.[0].headers.get('cookie')).toBe(SESSION.cookie);
    expect(upstream).toHaveBeenCalledTimes(0);
    expect(cache.match).toHaveBeenCalledTimes(0);
    expect(cache.put).toHaveBeenCalledTimes(0);
  });

  it('schedules one failed stale refresh and keeps the cached response', async () => {
    const { handle, upstream, cache, work, ctx } = setup();
    cache.match.mockResolvedValueOnce(
      new Response('stale', {
        headers: { 'x-gateway-stored-at': '1000' },
      })
    );
    const response = await handle(new Request(ABOUT), MARKETING_ENV, ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('stale');
    expect(response.headers.get('x-gateway-cache')).toBe('STALE');
    expect(work).toHaveLength(1);
    await Promise.all(work);
    expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request), {
      redirect: 'manual',
    });
    expect(cache.match).toHaveBeenCalledTimes(1);
    expect(cache.put).toHaveBeenCalledTimes(0);
  });

  it('forwards a legacy subdomain write once even when its binding is unavailable', async () => {
    const { upstream } = setup();
    const fetch = vi.fn(
      async (_request: Request) => new Response('Unavailable', { status: 503 })
    );
    const request = new Request('https://tasks.tuturuuu.com/api/fixture', {
      method: 'POST',
      body: 'fixture',
    });
    const response = await redirectWorker.fetch(request, {
      APP_TASKS: { fetch },
      SUBDOMAIN_REDIRECT_APPS: 'tasks',
    });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('Unavailable');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
    expect(upstream).toHaveBeenCalledTimes(0);
  });
});

it.each([
  ['Accept-Language', 'vi'],
  ['Cookie', 'NEXT_LOCALE=vi'],
])(
  'keeps the Marketing GET cache aligned when the HTTP hop strips %s',
  async (header, value) => {
    const { handle, upstream, cache } = setup();
    upstream.mockImplementation(
      async (request) =>
        new Response(
          request.headers.get(header) === value ? 'Vietnamese' : 'English'
        )
    );
    const withConnection = () =>
      new Request(ABOUT, {
        headers: { [header]: value, Connection: header },
      });

    const defaultLocale = await handle(withConnection(), MARKETING_ENV);
    expect(defaultLocale.headers.get('x-gateway-cache')).toBe('MISS');
    expect(await defaultLocale.text()).toBe('English');

    const vietnamese = await handle(
      new Request(ABOUT, { headers: { [header]: value } }),
      MARKETING_ENV
    );
    expect(await vietnamese.text()).toBe('Vietnamese');
    expect(vietnamese.headers.get('x-gateway-cache')).toBe('MISS');

    const cachedDefault = await handle(withConnection(), MARKETING_ENV);
    expect(await cachedDefault.text()).toBe('English');
    expect(cachedDefault.headers.get('x-gateway-cache')).toBe('HIT');
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(cache.put).toHaveBeenCalledTimes(2);
  }
);

it('rebuilds public forwarding headers and strips hop-by-hop fields for Marketing HTTP', async () => {
  const { handle, upstream, cache, ctx } = setup();
  upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
  const removedHeaders = [
    'connection',
    'keep-alive',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'x-hop-fixture',
    'forwarded',
    'x-forwarded-for',
    'x-forwarded-port',
    'x-real-ip',
    'x-tuturuuu-origin-auth',
    'x-tuturuuu-origin-worker',
    'x-tuturuuu-user-id',
  ];
  const headers = new Headers();
  for (const name of removedHeaders) headers.set(name, 'untrusted');
  headers.set('connection', 'keep-alive, X-Hop-Fixture');
  headers.set('x-forwarded-host', 'untrusted.example');
  headers.set('x-forwarded-proto', 'http');
  headers.set('cf-connecting-ip', '192.0.2.1');
  headers.set('content-type', 'text/plain');
  const response = await handle(
    new Request(`${ABOUT}?ref=a%2Fb`, {
      method: 'POST',
      headers,
      body: 'fixture-body',
    }),
    MARKETING_ENV,
    ctx
  );

  expect(response.status).toBe(204);
  expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request), {
    redirect: 'manual',
  });
  const sent = upstream.mock.calls[0]?.[0];
  expect(sent?.url).toBe('https://marketing.example/about?ref=a%2Fb');
  expect(sent?.method).toBe('POST');
  expect(await sent?.text()).toBe('fixture-body');
  expect(sent?.headers.get('content-type')).toBe('text/plain');
  expect(sent?.headers.get('cf-connecting-ip')).toBe('192.0.2.1');
  expect(sent?.headers.get('x-forwarded-host')).toBe('tuturuuu.com');
  expect(sent?.headers.get('x-forwarded-proto')).toBe('https');
  expect(sent?.headers.get('x-gateway-hop')).toBe('1');
  for (const name of removedHeaders)
    expect(sent?.headers.get(name), name).toBeNull();
  expect(cache.match).toHaveBeenCalledTimes(0);
  expect(cache.put).toHaveBeenCalledTimes(0);
});
