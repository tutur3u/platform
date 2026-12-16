import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
import { BUILD_INFO_ROUTES, buildInfoRouteResponse } from './build-info-route';
import { manifest } from './manifest';
import {
  type CacheLike,
  createHandler,
  type Env,
  type ServiceBinding,
} from './worker';

const committed = readCommittedConfig(false) as {
  vars: Record<string, string>;
  services: { binding: string; service: string }[];
};

class MemoryCache implements CacheLike {
  entries = new Map<string, Response>();
  async match(request: Request) {
    return this.entries.get(request.url)?.clone();
  }
  async put(request: Request, response: Response) {
    this.entries.set(request.url, response);
  }
}

/**
 * The gateway env built from the committed vars and service bindings. Every
 * binding records the request it receives and answers with the name of its
 * Worker; `web` stands for the fallback web family.
 */
function committedEnv(
  overrides: Record<string, ServiceBinding | string | undefined> = {},
  answer: (service: string) => Response = (service) =>
    new Response(JSON.stringify({ appName: service }), {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=600',
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'probe=1; Path=/',
        'X-Upstream': 'leak',
      },
    })
) {
  const calls: { service: string; request: Request }[] = [];
  const worker = (service: string): ServiceBinding => ({
    fetch: async (request) => {
      calls.push({ service, request });
      return answer(service);
    },
  });
  const env = {
    ...committed.vars,
    ...Object.fromEntries(
      committed.services.map(({ binding, service }) => [
        binding,
        worker(service),
      ])
    ),
    WEB_FAMILY_WEB_REST: worker('web'),
    ...overrides,
  } as unknown as Env;
  return { env, calls, reached: () => calls.map((call) => call.service) };
}

const cache = new MemoryCache();
const handle = createHandler({ cache: () => cache, now: () => 0, manifest });
const PATH = '/worlds/api/build-info';
const apex = (path: string, init?: RequestInit) =>
  new Request(`https://tuturuuu.com${path}`, init);

beforeEach(() => {
  cache.entries.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('unexpected HTTP origin request');
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

describe('Worlds build-info route', () => {
  it('binds only the exact build-info path to tuturuuu-worlds, with no /worlds mount', () => {
    expect(BUILD_INFO_ROUTES).toEqual({ [PATH]: 'BUILD_INFO_WORLDS' });
    expect(
      committed.services.filter(({ service }) => service === 'tuturuuu-worlds')
    ).toEqual([{ binding: 'BUILD_INFO_WORLDS', service: 'tuturuuu-worlds' }]);
    const paths = (committed.vars.GATEWAY_MOUNTED_PATHS ?? '').split(',');
    expect(paths.filter((path) => path.startsWith('/worlds'))).toEqual([]);
  });

  it.each([
    ['GET', PATH],
    ['GET', `${PATH}?fresh=1`],
    ['HEAD', PATH],
  ])('serves %s %s from the Worlds Worker, unstored', async (method, path) => {
    const { env, calls, reached } = committedEnv();
    const response = await handle(apex(path, { method }), env);
    expect(reached()).toEqual(['tuturuuu-worlds']);
    expect(calls[0]?.request.method).toBe(method);
    // The Worker sees the exact path and no query.
    expect(calls[0]?.request.url).toBe(`https://tuturuuu.com${PATH}`);
    expect(response.status).toBe(200);
    // Only the gateway's own headers leave; nothing from the Worker but its
    // JSON content type.
    expect([...response.headers.keys()].sort()).toEqual([
      'cache-control',
      'content-type',
      'x-content-type-options',
      'x-gateway-cache',
    ]);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe(
      'application/json; charset=utf-8'
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-gateway-cache')).toBe('BUILD-INFO');
    expect(await response.text()).toBe(
      method === 'HEAD' ? '' : JSON.stringify({ appName: 'tuturuuu-worlds' })
    );
    // Nothing is stored for a later request.
    expect(cache.entries.size).toBe(0);
  });

  it('strips credentials and client forwarding headers before the Worker', async () => {
    const { env, calls } = committedEnv();
    await handle(
      apex(PATH, {
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer secret',
          Cookie: 'sb-access-token=secret; other=1',
          'X-Forwarded-Host': 'evil.example',
          'X-Forwarded-For': '203.0.113.9',
          'Proxy-Authorization': 'Basic secret',
          'X-Tuturuuu-App-Redeem-Proof': 'proof',
          Upgrade: 'websocket',
          Referer: 'https://tuturuuu.com/private?token=secret',
          'X-Custom': 'probe',
        },
      }),
      env
    );
    const headers = calls[0]?.request.headers;
    // Only Accept and the gateway hop marker leave the gateway.
    expect([...(headers?.entries() ?? [])].sort()).toEqual([
      ['accept', 'application/json'],
      ['x-gateway-hop', '1'],
    ]);
  });

  it('refuses a request that already crossed the gateway', async () => {
    const { env, reached } = committedEnv();
    const response = await handle(
      apex(PATH, { headers: { 'x-gateway-hop': '1' } }),
      env
    );
    expect(response.status).toBe(508);
    expect(reached()).toEqual([]);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'refuses %s with 405 and reaches no Worker',
    async (method) => {
      const { env, reached } = committedEnv();
      const response = await handle(apex(PATH, { method }), env);
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('GET, HEAD');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(reached()).toEqual([]);
    }
  );

  it.each([
    `${PATH}/`,
    `${PATH}/extra`,
    `${PATH}x`,
    '/worlds/api/build%2Dinfo',
    '/Worlds/api/build-info',
    '/worlds/api',
    '/worlds/api/other',
    '/worlds',
    '/worlds/explore',
    '/en/worlds/api/build-info',
    '//worlds/api/build-info',
    '/worlds//api/build-info',
    `${PATH};x`,
  ])('keeps %s on Web', async (path) => {
    const { env, reached } = committedEnv();
    const response = await handle(apex(path), env);
    expect(reached()).toEqual(['web']);
    expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
  });

  it('never falls back to Web when the Worlds Worker is unbound or fails', async () => {
    const unbound = committedEnv({ BUILD_INFO_WORLDS: undefined });
    const missing = await handle(apex(PATH), unbound.env);
    expect(missing.status).toBe(502);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(missing.headers.get('location')).toBeNull();
    expect(unbound.reached()).toEqual([]);

    const failing = committedEnv({
      BUILD_INFO_WORLDS: {
        fetch: async () => {
          throw new Error('Worker not found');
        },
      },
    });
    const failed = await handle(apex(PATH), failing.env);
    expect(failed.status).toBe(502);
    expect(failed.headers.get('location')).toBeNull();
    expect(failing.reached()).toEqual([]);

    const head = await handle(apex(PATH, { method: 'HEAD' }), unbound.env);
    expect(head.status).toBe(502);
    expect(await head.text()).toBe('');
  });

  it('keeps a Worker 404 a plain 404 without its body or headers', async () => {
    const { env, reached } = committedEnv(
      {},
      () =>
        new Response('<script>leak</script>', {
          status: 404,
          headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'a=1' },
        })
    );
    const response = await handle(apex(PATH), env);
    expect(reached()).toEqual(['tuturuuu-worlds']);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe('text/plain');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toBe('build-info not found');
  });

  it.each([
    [
      'a redirect',
      302,
      'application/json',
      { Location: 'https://evil.example' },
    ],
    ['a permanent redirect', 308, 'application/json', { Location: '/login' }],
    ['a server error', 500, 'application/json', {}],
    ['a created status', 201, 'application/json', {}],
    ['HTML', 200, 'text/html', {}],
    ['JSON-like text', 200, 'text/plain; charset=utf-8', {}],
    ['a JSON suffix type', 200, 'application/problem+json', {}],
    ['a lookalike type', 200, 'application/jsonp', {}],
    ['a second media type', 200, 'application/json, text/html', {}],
    ['no content type', 200, '', {}],
  ])('answers 502 for %s from the Worker', async (_, status, type, extra) => {
    const { env } = committedEnv(
      {},
      () =>
        new Response(status >= 300 && status < 400 ? null : '{"a":1}', {
          status,
          headers: { ...(type ? { 'Content-Type': type } : {}), ...extra },
        })
    );
    const response = await handle(apex(PATH), env);
    expect(response.status).toBe(502);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toBe('text/plain');
    expect(await response.text()).toBe('gateway build-info invalid');
  });

  it('yields to an active /worlds mount, which serves every method', async () => {
    const { env, reached } = committedEnv();
    const mounted = {
      ...env,
      GATEWAY_MOUNTED_PATHS: `${committed.vars.GATEWAY_MOUNTED_PATHS},/worlds,/worlds/*`,
      MOUNT_WORLDS: {
        fetch: async () => new Response('mount', { status: 201 }),
      },
    } as unknown as Env;
    const response = await handle(apex(PATH, { method: 'POST' }), mounted);
    expect(response.status).toBe(201);
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(reached()).toEqual([]);
  });

  it('yields to a /worlds mount that refuses an invalid path', async () => {
    const { env } = committedEnv();
    const mounted = {
      ...env,
      GATEWAY_MOUNTED_PATHS: `${committed.vars.GATEWAY_MOUNTED_PATHS},/worlds,/worlds/*`,
      MOUNT_WORLDS: { fetch: async () => new Response('mount') },
    } as unknown as Env;
    const isMounted = vi.fn(() => true);
    expect(await buildInfoRouteResponse(apex(PATH), mounted, isMounted)).toBe(
      null
    );
    expect(isMounted).toHaveBeenCalledOnce();
  });

  it('serves only the public host', async () => {
    const { env, reached } = committedEnv();
    await handle(new Request(`https://example.com${PATH}`), env);
    expect(reached()).not.toContain('tuturuuu-worlds');
    const unset = committedEnv({ PUBLIC_HOST: undefined });
    await handle(apex(PATH), unset.env);
    expect(unset.reached()).not.toContain('tuturuuu-worlds');
  });

  it.each([
    'https://tuturuuu.com/worlds/api/x/../build-info',
    'https://tuturuuu.com/worlds/api/./build-info',
    'https://tuturuuu.com/worlds/api/%2e/build-info',
    'https://user:pw@tuturuuu.com/worlds/api/build-info',
    'https://user@tuturuuu.com/worlds/api/build-info',
    'https://:pw@tuturuuu.com/worlds/api/build-info',
    'https://tuturuuu.com\\worlds/api/build-info',
  ])('never routes the raw spelling %s', async (url) => {
    const { env, reached } = committedEnv();
    // Request() normalizes these spellings, so the raw URL is passed as is.
    const request = {
      url,
      method: 'GET',
      headers: new Headers(),
    } as unknown as Request;
    expect(await buildInfoRouteResponse(request, env, () => false)).toBe(null);
    expect(reached()).toEqual([]);
  });
});
