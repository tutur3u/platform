import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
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
 * binding answers with the name of the Worker it targets; `web` stands for the
 * fallback web family.
 */
function committedEnv(
  overrides: Record<string, ServiceBinding | string | undefined> = {}
) {
  const calls: { service: string; request: Request }[] = [];
  const worker = (service: string): ServiceBinding => ({
    fetch: async (request) => {
      calls.push({ service, request });
      return new Response(service);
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
  const reached = () => calls.map((call) => call.service);
  return { env, calls, reached, worker };
}

/**
 * Gateway env with /worlds mounted and bound to `tuturuuu-worlds`, used to
 * exercise mount routing independently of whether the committed gateway binds
 * the unpublished Worlds Worker.
 */
function mountedWorldsEnv(
  overrides: Record<string, ServiceBinding | string | undefined> = {}
) {
  const { env, calls, reached, worker } = committedEnv();
  const basePaths = committed.vars.GATEWAY_MOUNTED_PATHS ?? '';
  const mountedPaths = basePaths.split(',').includes('/worlds')
    ? basePaths
    : `${basePaths},/worlds,/worlds/*`;
  const mounted = {
    ...env,
    GATEWAY_MOUNTED_PATHS: mountedPaths,
    MOUNT_WORLDS: worker('tuturuuu-worlds'),
    ...overrides,
  } as unknown as Env;
  return { env: mounted, calls, reached };
}

const cache = new MemoryCache();
const handle = createHandler({ cache: () => cache, now: () => 0, manifest });
const apex = (path: string, init?: RequestInit) =>
  new Request(`https://tuturuuu.com${path}`, init);

beforeEach(() => {
  cache.entries.clear();
  // Every dispatch in these tests goes through a service binding.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('unexpected HTTP origin request');
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

describe('Committed Worlds fallback (unpublished Worker)', () => {
  it('omits MOUNT_WORLDS and /worlds paths from the committed gateway config', () => {
    const patterns = (committed.vars.GATEWAY_MOUNTED_PATHS ?? '')
      .split(',')
      .map((entry) => entry.trim());
    expect(patterns).not.toContain('/worlds');
    expect(patterns).not.toContain('/worlds/*');
    expect(
      committed.services.some((entry) => entry.binding === 'MOUNT_WORLDS')
    ).toBe(false);
  });

  it.each([
    '/worlds',
    '/worlds/',
    '/worlds/explore',
    '/worlds/personal/boards',
    '/worlds/api/build-info/',
    '/en/worlds',
    '/vi/worlds',
  ])('routes %s to the Web family while Worlds is unbound', async (path) => {
    const { env, reached } = committedEnv();
    const response = await handle(apex(path), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
    expect(reached()).toEqual(['web']);
  });
});

describe('Worlds mount', () => {
  it.each([
    '/worlds',
    '/worlds/',
    '/worlds/explore',
    '/worlds/mind/personal',
    '/worlds/mind/personal/boards/b1',
    '/worlds/labs',
    '/worlds/labs/request-access',
    '/worlds/hive',
    '/worlds/studio/personal',
    '/worlds/login',
    '/worlds/verify-token',
    '/worlds/logout',
    '/worlds/api/build-info',
    '/worlds/api/room',
    '/worlds/api/labs/room',
    '/worlds/_serverFn/abc',
    '/worlds/assets/app.js',
    '/worlds/robots.txt',
    // Probe-shaped names belong to the app, as on every mount.
    '/worlds/notes.env',
  ])(
    'dispatches %s to the Worlds Worker with its original URL',
    async (path) => {
      const { env, calls, reached } = mountedWorldsEnv();
      const url = `https://tuturuuu.com${path}?ref=a&ref=b%20c`;
      const response = await handle(new Request(url), env);
      expect(await response.text()).toBe('tuturuuu-worlds');
      expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
      expect(reached()).toEqual(['tuturuuu-worlds']);
      expect(calls[0]?.request.url).toBe(url);
      expect(cache.entries.size).toBe(0);
    }
  );

  it('dispatches a bare query without a path rewrite', async () => {
    const { env, calls } = mountedWorldsEnv();
    await handle(apex('/worlds?lang=vi'), env);
    expect(calls[0]?.service).toBe('tuturuuu-worlds');
    expect(calls[0]?.request.url).toBe('https://tuturuuu.com/worlds?lang=vi');
  });

  it('forwards a mutation unchanged, minus client forwarding headers', async () => {
    const { env, calls, reached } = mountedWorldsEnv();
    const response = await handle(
      apex('/worlds/_serverFn/abc', {
        method: 'POST',
        body: '{"boardId":"b1"}',
        headers: {
          authorization: 'Bearer fixture-only',
          'content-type': 'application/json',
          cookie: 'sb-access=1',
          origin: 'https://tuturuuu.com',
          'x-forwarded-host': 'evil.example',
          'x-tuturuuu-app-base': '/evil',
          'x-turnstile-token': 'captcha-fixture',
        },
      }),
      env
    );
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(reached()).toEqual(['tuturuuu-worlds']);
    const forwarded = calls[0]?.request as Request;
    expect(forwarded.method).toBe('POST');
    expect(await forwarded.text()).toBe('{"boardId":"b1"}');
    expect(forwarded.headers.get('authorization')).toBe('Bearer fixture-only');
    expect(forwarded.headers.get('content-type')).toBe('application/json');
    expect(forwarded.headers.get('cookie')).toBe('sb-access=1');
    expect(forwarded.headers.get('origin')).toBe('https://tuturuuu.com');
    expect(forwarded.headers.get('x-turnstile-token')).toBe('captcha-fixture');
    expect(forwarded.headers.get('x-forwarded-host')).toBeNull();
    expect(forwarded.headers.get('x-tuturuuu-app-base')).toBeNull();
  });

  it.each(['/worlds-team', '/world', '/worldss', '/en/worlds', '/vi/worlds'])(
    'leaves %s with Web',
    async (path) => {
      const { env, reached } = mountedWorldsEnv();
      const response = await handle(apex(path), env);
      expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
      expect(reached()).toEqual(['web']);
    }
  );

  it.each(['/worlds/api/room', '/worlds/api/labs/room'])(
    'forwards the WebSocket handshake and upstream upgrade for %s',
    async (path) => {
      // Node cannot construct a Worker WebSocket upgrade response.
      const upgrade = Object.assign(new Response(), { webSocket: {} });
      Object.defineProperty(upgrade, 'status', { value: 101 });
      const fetch = vi.fn(async (_request: Request) => upgrade);
      const { env, reached } = mountedWorldsEnv({ MOUNT_WORLDS: { fetch } });
      const request = apex(path, {
        headers: {
          upgrade: 'websocket',
          origin: 'https://tuturuuu.com',
          cookie: 'fixture_session=1',
          'x-forwarded-host': 'evil.example',
          'x-tuturuuu-app-base': '/evil',
        },
      });

      expect(await handle(request, env)).toBe(upgrade);
      expect(fetch).toHaveBeenCalledOnce();
      const forwarded = fetch.mock.calls[0]?.[0] as Request;
      expect(forwarded.url).toBe(request.url);
      expect(forwarded.headers.get('upgrade')).toBe('websocket');
      expect(forwarded.headers.get('origin')).toBe('https://tuturuuu.com');
      expect(forwarded.headers.get('cookie')).toBe('fixture_session=1');
      expect(forwarded.headers.get('x-forwarded-host')).toBeNull();
      expect(forwarded.headers.get('x-tuturuuu-app-base')).toBeNull();
      expect(reached()).toEqual([]);
      expect(cache.entries.size).toBe(0);
    }
  );

  it.each(['demo.worlds.tuturuuu.com', 'www.tuturuuu.com', 'evil.example'])(
    'mounts nothing on %s',
    async (host) => {
      const { env, reached } = mountedWorldsEnv();
      const response = await handle(
        new Request(`https://${host}/worlds/boards`),
        env
      );
      expect(response.status).toBe(503);
      expect(reached()).toEqual([]);
    }
  );

  it('keeps every other committed mount on its own Worker', async () => {
    const paths = committed.vars
      .GATEWAY_MOUNTED_PATHS!.split(',')
      .filter((path) => path !== '/worlds' && path !== '/worlds/*');
    expect(paths.length).toBeGreaterThan(10);
    for (const pattern of paths) {
      const base = pattern.replace(/\/\*$/u, '');
      const path = pattern.replace(/\*$/u, 'fixture');
      const binding = `MOUNT_${base.slice(1).toUpperCase()}`;
      const expected = committed.services.find(
        (entry) => entry.binding === binding
      )?.service;
      const { env, reached } = committedEnv();
      await handle(apex(path), env);
      expect(reached(), path).toEqual([expected]);
    }
  });
});

describe('Worlds mount failure behaviour', () => {
  const paths = [
    '/worlds',
    '/worlds/personal/boards',
    '/worlds/api/build-info',
  ];

  // The exact build-info route keeps /worlds/api/build-info off Web.
  it.each(paths.filter((path) => path !== '/worlds/api/build-info'))(
    'sends %s to the web family while MOUNT_WORLDS is unbound',
    async (path) => {
      const { env, reached } = mountedWorldsEnv({ MOUNT_WORLDS: undefined });
      const response = await handle(apex(path), env);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-gateway-cache')).toBe('FAMILY');
      expect(reached()).toEqual(['web']);
    }
  );

  it.each(
    paths.flatMap((path) => [[path, 'GET'] as const, [path, 'POST'] as const])
  )(
    'returns the Worlds Worker 404 for %s (%s) without retrying on Web',
    async (path, method) => {
      const fetch = vi.fn(
        async (_request: Request) =>
          new Response('Not Found', {
            status: 404,
            headers: { 'cache-control': 'private, no-store' },
          })
      );
      const { env, reached } = mountedWorldsEnv({ MOUNT_WORLDS: { fetch } });
      const response = await handle(
        apex(path, {
          method,
          ...(method === 'POST' ? { body: 'once' } : {}),
        }),
        env
      );
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('Not Found');
      expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(reached()).toEqual([]);
      expect(cache.entries.size).toBe(0);
    }
  );

  it('answers 502 for a binding that throws, and only on Worlds paths', async () => {
    const fetch = vi.fn(async (_request: Request): Promise<Response> => {
      throw new Error('fixture: Worker unavailable');
    });
    const { env, reached } = mountedWorldsEnv({ MOUNT_WORLDS: { fetch } });
    const response = await handle(apex('/worlds/boards'), env);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe('gateway mounted app unreachable');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reached()).toEqual([]);

    await handle(apex('/tasks'), env);
    await handle(apex('/personal/worlds'), env);
    expect(reached()).toEqual(['tuturuuu-tasks', 'web']);
  });
});
