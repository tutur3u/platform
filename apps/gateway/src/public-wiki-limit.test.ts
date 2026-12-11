import { describe, expect, it, vi } from 'vitest';
import cloudflareConfig from '../cloudflare.config';
import { manifest } from './manifest';
import { PUBLIC_WIKI_RATE_LIMIT } from './public-wiki-limit';
import { createHandler, type Env } from './worker';

const ip = '192.0.2.10';
const origin = 'https://tuturuuu.com';

function setup(binding: Env['PUBLIC_WIKI_RATE_LIMIT'], wikiMounted = true) {
  const upstream = vi.fn(async () => new Response('page'));
  const handle = createHandler({
    manifest,
    now: () => 0,
    cache: () => ({
      match: async () => undefined,
      put: async () => {},
    }),
  });
  const env: Env = {
    PUBLIC_HOST: 'tuturuuu.com',
    GATEWAY_MOUNTED_PATHS: wikiMounted
      ? '/wiki,/wiki/*,/tasks,/tasks/*'
      : '/tasks,/tasks/*',
    MOUNT_WIKI: { fetch: upstream },
    MOUNT_TASKS: { fetch: upstream },
    WEB_FAMILY_WEB_REST: { fetch: upstream },
    PUBLIC_WIKI_RATE_LIMIT: binding,
  };
  const request = (path: string, client = ip, method = 'GET') =>
    handle(
      new Request(`${origin}${path}`, {
        method,
        headers: {
          'CF-Connecting-IP': client,
          'x-forwarded-for': '198.51.100.1',
        },
      }),
      env
    );
  return { request, upstream };
}

describe('public Wiki ingress', () => {
  it('admits 30 requests across reader aliases and stops the 31st before dispatch', async () => {
    const counts = new Map<string, number>();
    const limit = vi.fn(async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= PUBLIC_WIKI_RATE_LIMIT.simple.limit };
    });
    const { request, upstream } = setup({ limit });
    const aliases = [
      '/wiki/tuturuuu',
      '/vi/wiki/lumen/vi/install',
      '/en/wiki/tuturuuu/guide/',
      '/vi/wiki/p/ref/guide',
    ];
    for (let index = 0; index < 30; index++) {
      expect((await request(aliases[index % aliases.length]!)).status).toBe(
        200
      );
    }
    const blocked = await request('/wiki/tuturuuu?next=arbitrary');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('10');
    expect(blocked.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await blocked.text()).toBe('');
    expect(upstream).toHaveBeenCalledTimes(30);
    expect(limit).toHaveBeenCalledTimes(31);
    expect([...counts.keys()]).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/u),
    ]);
    expect((await request('/wiki/tuturuuu', '192.0.2.11')).status).toBe(200);
    expect(counts.size).toBe(2);
  });

  it.each([
    ['/wiki/lumen', 'GET'],
    ['/en/wiki/lumen/en/install', 'GET'],
    ['/vi/wiki/lumen/vi/install/', 'GET'],
    ['/WIKI/LUMEN', 'GET'],
    ['/wiki//lumen', 'GET'],
    ['/wiki%2Flumen', 'GET'],
    ['/WIKI/tuturuuu', 'GET'],
    ['//wiki/tuturuuu', 'GET'],
    ['/wiki%2Ftuturuuu', 'GET'],
    ['/wiki%252Ftuturuuu', 'GET'],
    ['/wiki;x/tuturuuu', 'GET'],
    ['/%2577iki/tuturuuu', 'GET'],
    ['/vi/%2577iki/%zz', 'GET'],
    ['/api/v1/wiki%252Fshare%252Fexchange', 'POST'],
    ['/en%2fwiki/tuturuuu', 'GET'],
    ['/en/wiki/../wiki/tuturuuu', 'GET'],
    ['/wiki/s?next=/wiki/tuturuuu', 'HEAD'],
    ['/vi/wiki/p/example/page/', 'GET'],
    ['/wiki/p/space/image', 'GET'],
    ['/api/v1/wiki/share/exchange', 'POST'],
    ['/api/v1/workspaces/ws/wiki/spaces/space/assets/photo', 'GET'],
  ])('stops %s before upstream on a full bucket', async (path, method) => {
    const limit = vi.fn(async () => ({ success: false }));
    const { request, upstream } = setup({ limit });
    expect((await request(path, ip, method)).status).toBe(429);
    expect(limit).toHaveBeenCalledOnce();
    expect(upstream).not.toHaveBeenCalled();
  });

  it('limits future Wiki paths routed to Web before the app mount is admitted', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const { request, upstream } = setup({ limit }, false);
    expect((await request('/wiki/space/image')).status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('shares a bucket across IPv6 addresses within one /64', async () => {
    const limit = vi.fn(async (_value: { key: string }) => ({ success: true }));
    const { request } = setup({ limit });
    await request('/wiki/tuturuuu', '2001:db8::1');
    await request('/vi/wiki/tuturuuu', '2001:0db8:0:0:2::5');
    await request('/wiki/tuturuuu', '2001:db8:0:1::1');
    expect(limit.mock.calls[0]).toEqual(limit.mock.calls[1]);
    expect(limit.mock.calls[1]).not.toEqual(limit.mock.calls[2]);
  });

  it('fails closed on missing, invalid or unavailable edge identity and limiter', async () => {
    const throwing = {
      limit: vi.fn(async () => {
        throw new Error('unavailable');
      }),
    };
    for (const [binding, client] of [
      [undefined, ip],
      [throwing, 'invalid IP'],
      [throwing, ip],
    ] as const) {
      const { request, upstream } = setup(binding);
      const response = await request('/wiki/tuturuuu', client);
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.text()).toBe('');
      expect(upstream).not.toHaveBeenCalled();
    }
    expect(throwing.limit).toHaveBeenCalledOnce();
  });

  it('does not gate signed-in satellite and unrelated mount dispatch', async () => {
    const { request, upstream } = setup(undefined);
    expect((await request('/wiki/en/acme/handbook')).status).toBe(200);
    expect((await request('/tasks?query=/wiki/tuturuuu')).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('binds the tested 30 requests per 10 seconds in the cf source config', () => {
    expect(cloudflareConfig.worker.env.PUBLIC_WIKI_RATE_LIMIT).toEqual({
      type: 'rate-limit',
      namespace: PUBLIC_WIKI_RATE_LIMIT.namespace,
      simple: { limit: 30, period: 10 },
    });
  });
});
