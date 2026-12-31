import { afterEach, describe, expect, it, vi } from 'vitest';
import inventory from '../../web/start-route-manifest.json';
import { invalidApiPath, withApiPathAdmission } from './api-path-admission';
import { manifest } from './manifest';
import routeTable from './web-routes.generated.json';
import { createHandler } from './worker';

const workspaceIds = [
  '00000000-0000-0000-0000-000000000003',
  'personal',
  'internal',
  'acme_ops-2',
];
const delivery = (id: string) =>
  `/api/v1/workspaces/${id}/external-projects/delivery`;
const junk = [
  [delivery('bad!id'), 400],
  [delivery('%20personal%20'), 400],
  [delivery('%C2%A0personal'), 400],
  ['/api/v1%', 400],
  ['/api/%761%zz/workspaces/bad!id', 400],
  ['/api/v1%2fworkspaces%2fbad!id', 400],
  ['/api/v1%00/workspaces', 400],
  ['//api/v1/workspaces/bad!id', 400],
  [delivery('%00'), 400],
  [delivery('%C2%85'), 400],
  [delivery('%'), 400],
  [delivery(''), 400],
  [delivery('x'.repeat(65)), 400],
  [`/api/v1/users/me/workspaces/bad!id/configs/test`, 400],
  [`/api/v1/storage/${'a'.repeat(2049)}`, 400],
  ['/api/v1[object%20Object]', 400],
  ['/api/v1%5Bobject%20Object%5D', 400],
  ['/api/v1/no-such-family', 404],
  ['/api/v1/hive%2Fservers', 404],
  ['/api/v1/auth%2F..%2Fhive', 404],
] as const;

function setup() {
  const run = vi.fn(async () => {});
  const reserve = vi.fn(async () => {});
  const supabase = vi.fn();
  const core = withApiPathAdmission({
    async fetch() {
      await run();
      await reserve();
      supabase();
      return new Response(null, { status: 204 });
    },
  });
  const dispatch = vi.fn(async (request: Request) =>
    core.fetch(request, undefined, undefined)
  );
  const gateway = createHandler({
    cache: () => {
      throw new Error('API requests should not use the gateway cache');
    },
    now: Date.now,
    manifest,
  });
  // The page Worker takes the language off a path, as the website does.
  const pages = vi.fn(async (request: Request) => {
    const { origin, pathname } = new URL(request.url);
    return new Response(null, {
      status: 307,
      headers: { Location: origin + pathname.replace(/^\/(?:en|vi)/u, '') },
    });
  });
  const request = (path: string, ip = '192.0.2.1', method = 'GET') =>
    new Request(`https://tuturuuu.com${path}`, {
      method,
      headers: { 'cf-connecting-ip': ip },
    });
  return {
    run,
    reserve,
    supabase,
    dispatch,
    pages,
    throughGateway: (path: string, ip?: string, method?: string) =>
      gateway(request(path, ip, method), {
        PUBLIC_HOST: 'tuturuuu.com',
        GATEWAY_WEB_FAMILIES: 'api-core,dashboard',
        WEB_FAMILY_API_CORE: { fetch: dispatch },
        WEB_FAMILY_DASHBOARD: { fetch: pages },
      }),
    direct: (path: string, ip?: string) =>
      core.fetch(request(path, ip), undefined, undefined),
  };
}

afterEach(() => vi.useRealTimers());

describe('API path admission', () => {
  it.each([
    ['Web inventory', inventory.routes],
    ['Gateway table', routeTable.routes],
  ] as const)('admits all v1 routes in the %s', (_name, routes) => {
    const patterns = routes
      .map(({ pattern }) => pattern)
      .filter(
        (pattern) => pattern === '/api/v1' || pattern.startsWith('/api/v1/')
      );
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) {
      for (const id of workspaceIds) {
        const sample = pattern
          .replaceAll('[wsId]', id)
          .replaceAll(':wsId', id)
          .replaceAll(':eventId', 'sample')
          .replace(/\[\[\.\.\.[^\]]+\]\]|\[\.\.\.[^\]]+\]/gu, 'one/two')
          .replace(/\[[^\]]+\]/gu, 'sample');
        expect(invalidApiPath(sample), sample).toBeNull();
      }
    }
  });

  it('leaves other API versions outside admission', () => {
    expect(invalidApiPath('/api/v10/workspaces')).toBeNull();
    expect(invalidApiPath('/api/v2/workspaces')).toBeNull();
  });

  it.each([
    '/api/v1/infrastructure//deployments/calendar/production',
    '/api/v1/infrastructure/deployments//production',
    '/api/v1%2Finfrastructure/deployments/calendar/production',
    '/api/v1/infrastructure/deployments/%00/production',
    `/api/v1/infrastructure/deployments/${'a'.repeat(2049)}/production`,
  ])(
    'rejects malformed infrastructure path %s before forwarding',
    async (path) => {
      const edge = setup();
      const response = await edge.throughGateway(path);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Invalid API path' });
      expect(edge.dispatch).not.toHaveBeenCalled();
    }
  );

  it.each([
    '/api/v1/hive',
    '/api/v1/hive/',
    '/api/v1/hive/servers',
    '/api/v1/hive/access-requests/me',
    '/api/v1/HIVE/servers',
    '/api/v1/%68ive/servers',
    '/api/%761/hive/servers',
    '/%61pi/v1/hive/servers',
  ])('does not serve %s on the public address', async (path) => {
    const edge = setup();
    for (const method of ['GET', 'HEAD', 'POST']) {
      const response = await edge.throughGateway(path, undefined, method);
      expect(response.status, method).toBe(404);
      expect(await response.text(), method).toBe(
        method === 'HEAD' ? '' : '{"error":"API family not found"}'
      );
    }
    expect(edge.dispatch).not.toHaveBeenCalled();
    expect(edge.pages).not.toHaveBeenCalled();
    expect((await edge.direct(path)).status).toBe(204);
  });

  it.each(['en', 'vi'])(
    'never brings /%s/api/v1/hive to the API Worker',
    async (locale) => {
      const edge = setup();
      const first = await edge.throughGateway(`/${locale}/api/v1/hive/servers`);
      expect(first.status).toBe(307);
      expect(edge.pages).toHaveBeenCalledOnce();
      const { pathname } = new URL(first.headers.get('location') ?? '');
      expect(pathname).toBe('/api/v1/hive/servers');
      expect((await edge.throughGateway(pathname)).status).toBe(404);
      expect(edge.dispatch).not.toHaveBeenCalled();
    }
  );

  it.each(junk)(
    'rejects %s at either edge before guard or data access',
    async (path, status) => {
      const edge = setup();
      expect((await edge.throughGateway(path)).status).toBe(status);
      expect(edge.dispatch).not.toHaveBeenCalled();
      expect((await edge.direct(path)).status).toBe(status);
      expect(edge.run).not.toHaveBeenCalled();
      expect(edge.reserve).not.toHaveBeenCalled();
      expect(edge.supabase).not.toHaveBeenCalled();
    }
  );

  it('throttles an invalid burst without guard calls and still guards valid paths', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    const edge = setup();
    for (let i = 0; i < 128; i++) {
      const path = delivery(`bad!${i}`);
      const expected = i < 120 ? 400 : 429;
      expect((await edge.throughGateway(path)).status).toBe(expected);
      expect((await edge.direct(path)).status).toBe(expected);
    }
    expect(
      (await edge.throughGateway(delivery('bad!'), '192.0.2.2')).status
    ).toBe(400);
    expect(edge.dispatch).not.toHaveBeenCalled();
    expect(edge.run).not.toHaveBeenCalled();
    expect(edge.reserve).not.toHaveBeenCalled();
    expect(edge.supabase).not.toHaveBeenCalled();
    for (const id of workspaceIds) {
      expect((await edge.throughGateway(delivery(id))).status).toBe(204);
    }
    expect(edge.dispatch).toHaveBeenCalledTimes(workspaceIds.length);
    expect(edge.run).toHaveBeenCalledTimes(workspaceIds.length);
    expect(edge.reserve).toHaveBeenCalledTimes(workspaceIds.length);
    expect(edge.supabase).toHaveBeenCalledTimes(workspaceIds.length);
  });
});
