import { autoImplementMethods } from 'next/dist/server/route-modules/app-route/helpers/auto-implement-methods';
import {
  routeFamily,
  webRouteTable,
} from '../../../../../../gateway/src/web-route-table';
import { manifest } from '../../../../../../gateway/src/manifest';
import { createHandler, type Env } from '../../../../../../gateway/src/worker';
import { serveLabsPage } from '../../../../../../worlds/src/labs-page';
import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  getAccessRequest: vi.fn(),
  getMember: vi.fn(),
  getServer: vi.fn(),
  getSnapshot: vi.fn(),
  isSuspended: vi.fn(),
  listResearchSessions: vi.fn(),
  listServers: vi.fn(),
  upsertAccessRequest: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async (client: {
    auth: { getUser: () => Promise<{ data: { user: unknown } }> };
  }) => ({
    user: (await client.auth.getUser()).data.user,
    authError: null,
  }),
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
  isUserCurrentlySuspended: (...args: unknown[]) => mocks.isSuspended(...args),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  getBearerAccessToken: () => null,
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

vi.mock('@/lib/hive/labs-db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/hive/labs-db')>();
  return {
    ...actual,
    getHiveAccessRequestByUserId: (...args: unknown[]) =>
      mocks.getAccessRequest(...args),
    getHiveMemberByUserId: (...args: unknown[]) => mocks.getMember(...args),
    getHiveServer: (...args: unknown[]) => mocks.getServer(...args),
    getHiveSnapshot: (...args: unknown[]) => mocks.getSnapshot(...args),
    listHiveResearchSessions: (...args: unknown[]) =>
      mocks.listResearchSessions(...args),
    listHiveServers: (...args: unknown[]) => mocks.listServers(...args),
    upsertHiveAccessRequest: (...args: unknown[]) =>
      mocks.upsertAccessRequest(...args),
  };
});

import * as accessMeRoute from './access-requests/me/route';
import * as sessionsRoute from './servers/[serverId]/research-sessions/route';
import * as snapshotRoute from './servers/[serverId]/route';
import * as serversRoute from './servers/route';

const SERVER_ID = '10000000-0000-4000-8000-000000000001';
const USER_ID = '40000000-0000-4000-8000-000000000001';

const enabledServer = {
  created_at: '2026-12-01T00:00:00Z',
  description: null,
  enabled: true,
  id: SERVER_ID,
  max_players: 32,
  name: 'Alpha',
  ollama_state: {},
  settings: {},
  slug: 'alpha',
  total_currency: 100,
};

type Role =
  | 'none'
  | 'ordinary'
  | 'member'
  | 'disabled'
  | 'admin'
  | 'lookup-error';
function stubAuth(role: Role) {
  mocks.createClient.mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: {
          user:
            role === 'none'
              ? null
              : { email: `${role}@example.com`, id: USER_ID },
        },
        error: null,
      }),
    },
  });
  mocks.getMember.mockResolvedValue(
    role === 'member' || role === 'disabled'
      ? {
          created_at: '2026-12-28T00:00:00Z',
          enabled: true,
          id: 'member-1',
          notes: null,
          user_id: USER_ID,
        }
      : null
  );
  mocks.createAdminClient.mockResolvedValue({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue({
            data:
              role === 'admin' || role === 'disabled'
                ? { allow_role_management: true, enabled: role === 'admin' }
                : role === 'ordinary'
                  ? { allow_role_management: false, enabled: true }
                  : null,
            error:
              role === 'lookup-error' ? { message: 'fixture error' } : null,
          }),
        })),
      })),
    })),
  });
}

function nextReq(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  cookies: string[] = []
): NextRequest {
  return new NextRequest(`https://tuturuuu.com${path}`, {
    method,
    ...(body !== undefined && {
      body: JSON.stringify(body),
    }),
    headers: {
      'content-type': 'application/json',
      ...(cookies.length > 0 && { cookie: cookies.join('; ') }),
    },
  });
}

function serverParams(serverId = SERVER_ID) {
  return { params: Promise.resolve({ serverId }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'fixture-coordination-secret');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://labs-fixture.supabase.co');
  mocks.isSuspended.mockResolvedValue(false);
  mocks.getMember.mockResolvedValue(null);
  mocks.getAccessRequest.mockResolvedValue(null);
  mocks.listServers.mockResolvedValue([enabledServer]);
  mocks.getServer.mockResolvedValue(enabledServer);
  mocks.getSnapshot.mockResolvedValue({
    crops: [],
    events: [],
    inventories: [],
    npcs: [],
    server: enabledServer,
    state: {
      crdt_state: null,
      crdt_state_vector: null,
      op_seq: 1,
      revision: 1,
      world_data: { blocks: [], objects: [] },
    },
    warehouses: [],
  });
  mocks.listResearchSessions.mockResolvedValue([
    {
      createdAt: '2026-12-28T00:00:00Z',
      createdBy: USER_ID,
      description: 'Pilot',
      endedAt: null,
      id: 'sess-1',
      metadata: {},
      name: 'Run 1',
      serverId: SERVER_ID,
      startedAt: '2026-12-28T00:00:00Z',
      status: 'running',
      updatedAt: '2026-12-28T00:00:00Z',
    },
  ]);
});

const accessPath = '/api/v1/hive/access-requests/me';
const serversPath = '/api/v1/hive/servers';
const snapshotPath = `${serversPath}/${SERVER_ID}`;
const sessionsPath = `${snapshotPath}/research-sessions`;
const apiRoutes = new Map([
  [accessPath, autoImplementMethods(accessMeRoute)],
  [serversPath, autoImplementMethods(serversRoute)],
  [
    snapshotPath,
    autoImplementMethods({
      ...snapshotRoute,
      GET: (request) => snapshotRoute.GET(request, serverParams()),
    }),
  ],
  [
    sessionsPath,
    autoImplementMethods({
      ...sessionsRoute,
      GET: (request) => sessionsRoute.GET(request, serverParams()),
    }),
  ],
]);

// Dispatch real route exports with Next's HEAD, OPTIONS and 405 defaults.
// Only the database, identity and final Start render are fixtures.
async function api(request: Request): Promise<Response> {
  const methods = apiRoutes.get(new URL(request.url).pathname);
  if (!methods) return new Response(null, { status: 404 });
  const method = methods[request.method as keyof typeof methods];
  const response = await method(new NextRequest(request), {});
  if (!(response instanceof Response)) throw new Error('Invalid Labs response');
  return response;
}

function setup(mode: 'direct' | 'gateway') {
  const render = vi.fn(() => new Response('manager workspace'));
  const website = vi.fn(api);
  const gateway = createHandler({
    manifest,
    now: () => 0,
    cache: () => ({
      match: async () => undefined,
      put: async () => {
        throw new Error('unexpected cache write');
      },
    }),
  });
  const env: Env = {
    PUBLIC_HOST: 'tuturuuu.com',
    GATEWAY_WEB_FAMILIES: 'api-core',
    WEB_FAMILY_API_CORE: { fetch: website },
    WEB_FAMILY_WEB_REST: {
      fetch: async () => new Response(null, { status: 404 }),
    },
    GATEWAY_MOUNTED_PATHS: '/worlds/*',
    MOUNT_WORLDS: { fetch: page },
  };
  async function send(request: Request): Promise<Response> {
    if (mode === 'gateway') return gateway(request, env);
    return new URL(request.url).pathname.startsWith('/worlds/')
      ? page(request)
      : api(request);
  }
  async function page(request: Request): Promise<Response> {
    return serveLabsPage(request, render, send);
  }
  return {
    render,
    website,
    call: (path: string, method = 'GET') =>
      send(
        new Request('https://tuturuuu.com' + path, {
          method,
          headers: { cookie: 'sb-labs-fixture-auth-token=session' },
        })
      ),
  };
}

describe('Labs routes called directly', () => {
  it.each([
    ['none', 401],
    ['ordinary', 403],
    ['member', 403],
    ['disabled', 403],
    ['lookup-error', 500],
    ['admin', 200],
  ] as const)('checks every route and page for %s', async (role, status) => {
    stubAuth(role);
    const { call, render } = setup('direct');
    for (const method of ['GET', 'HEAD']) {
      for (const path of apiRoutes.keys()) {
        const res = await call(path, method);
        expect(res.status).toBe(status);
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        if (status !== 200)
          expect(await res.text()).not.toMatch(
            /Alpha|Run 1|systemPrompt|fixture error/
          );
      }
      const page = await call('/worlds/labs', method);
      expect(page.status).toBe(status === 500 ? 503 : status);
      expect(page.headers.get('Cache-Control')).toContain('no-store');
      expect((await call('/worlds/labs/request-access', method)).status).toBe(
        404
      );
    }
    if (status !== 200) {
      expect(render).not.toHaveBeenCalled();
      expect(mocks.listServers).not.toHaveBeenCalled();
      expect(mocks.getServer).not.toHaveBeenCalled();
      expect(mocks.getSnapshot).not.toHaveBeenCalled();
      expect(mocks.listResearchSessions).not.toHaveBeenCalled();
    } else {
      expect(render).toHaveBeenCalledTimes(2);
      expect(await (await call(serversPath)).json()).toMatchObject({
        isAdmin: true,
        servers: [{ name: 'Alpha' }],
      });
      expect(await (await call(accessPath)).json()).toMatchObject({
        isAdmin: true,
        request: null,
        member: null,
      });
    }
    expect(mocks.getMember).not.toHaveBeenCalled();
    expect(mocks.getAccessRequest).not.toHaveBeenCalled();
    expect(mocks.upsertAccessRequest).not.toHaveBeenCalled();
  });

  it('does not offer writes, access requests or imports even to managers', async () => {
    stubAuth('admin');
    const { call } = setup('direct');
    for (const path of apiRoutes.keys()) {
      const options = await call(path, 'OPTIONS');
      expect(options.status).toBe(204);
      expect(options.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'])
        expect((await call(path, method)).status).toBe(405);
    }
    // Only the generic API catch-all owns this path. No Web import handler
    // should match even if a request reaches api-core.
    const importPath = snapshotPath + '/mind-simulations';
    expect(routeFamily(importPath, manifest.locales)).toBe('api-core');
    expect(
      routeFamily(importPath, manifest.locales, {
        ...webRouteTable,
        routes: webRouteTable.routes.map((route) =>
          route.pattern === '/api/[[...rest]]'
            ? { ...route, family: 'api-catch-all' }
            : route
        ),
      })
    ).toBe('api-catch-all');
    const refused = await call(importPath, 'POST');
    expect(refused.status).toBe(404);
    for (const path of [
      serversPath + '/%00',
      serversPath + '/%zz',
      serversPath + '/%2F',
    ]) {
      expect([400, 404]).toContain((await call(path)).status);
    }
    expect(mocks.upsertAccessRequest).not.toHaveBeenCalled();
    expect(mocks.listServers).not.toHaveBeenCalled();
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
  });
});

describe('Labs behind the gateway', () => {
  it.each([
    'none',
    'ordinary',
    'member',
    'disabled',
    'lookup-error',
    'admin',
  ] as const)('answers 404 on every address for %s', async (role) => {
    stubAuth(role);
    const { call, website } = setup('gateway');
    const paths = [...apiRoutes.keys(), snapshotPath + '/mind-simulations'];
    for (const path of paths) {
      for (const method of [
        'GET',
        'HEAD',
        'OPTIONS',
        'POST',
        'PATCH',
        'PUT',
        'DELETE',
      ]) {
        const res = await call(path, method);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(await res.text(), `${method} ${path}`).toBe(
          method === 'HEAD' ? '' : '{"error":"API family not found"}'
        );
      }
    }
    expect(website).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(['GET', 'HEAD'])(
    'keeps the Labs page closed to a manager for %s',
    async (method) => {
      stubAuth('admin');
      const { call, render, website } = setup('gateway');
      const page = await call('/worlds/labs', method);
      expect(page.status).toBe(503);
      expect(page.headers.get('Cache-Control')).toContain('no-store');
      expect(render).not.toHaveBeenCalled();
      expect(website).not.toHaveBeenCalled();
    }
  );
});

describe('Web Labs Hive routes — access boundaries', () => {
  it('keeps a website session that carries another app cookie', async () => {
    stubAuth('admin');
    const foreign = createAppSessionToken({
      targetApp: 'mail',
      userId: USER_ID,
    }).token;

    const res = await serversRoute.GET(
      nextReq('/api/v1/hive/servers', 'GET', undefined, [
        'sb-labs-fixture-auth-token=session',
        `${APP_SESSION_COOKIE_NAME}=${foreign}`,
      ])
    );

    expect(res.status).toBe(200);
  });

  it('refuses a signed-out browser with a leftover app token', async () => {
    stubAuth('admin');
    const leftover = createAppSessionToken({
      targetApp: 'hive',
      userId: USER_ID,
    }).token;

    const res = await serversRoute.GET(
      nextReq('/api/v1/hive/servers', 'GET', undefined, [
        `${APP_LOGOUT_COOKIE_NAME}=1`,
        `${APP_SESSION_COOKIE_NAME}=${leftover}`,
      ])
    );

    expect(res.status).toBe(401);
    expect(mocks.listServers).not.toHaveBeenCalled();
  });

  it('refuses a suspended manager', async () => {
    stubAuth('admin');
    mocks.isSuspended.mockResolvedValue(true);

    const res = await serversRoute.GET(nextReq('/api/v1/hive/servers'));

    expect(res.status).toBe(403);
    expect(mocks.listServers).not.toHaveBeenCalled();
  });

  it('returns bytea CRDT columns as base64 and omits NPC system instructions', async () => {
    stubAuth('admin');
    mocks.getSnapshot.mockResolvedValueOnce({
      crops: [],
      events: [],
      inventories: [],
      npcs: [{ id: 'npc', system_prompt: 'sensitive fixture' }],
      server: enabledServer,
      state: {
        crdt_state: '\\x010203',
        crdt_state_vector: '\\xff00',
        op_seq: 1,
        revision: 1,
        world_data: { blocks: [], objects: [] },
      },
      warehouses: [],
    });

    const res = await snapshotRoute.GET(
      nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
      serverParams()
    );

    expect(await res.json()).toMatchObject({
      crdt: { state: 'AQID', stateVector: '/wA=' },
      npcs: [{ id: 'npc', systemPrompt: '' }],
    });
  });

  it('rejects malformed IDs before reads and returns 404 for missing servers', async () => {
    stubAuth('admin');

    for (const badId of ['not-a-uuid', '../evil']) {
      expect(
        (
          await snapshotRoute.GET(
            nextReq(`/api/v1/hive/servers/${badId}`),
            serverParams(badId)
          )
        ).status
      ).toBe(404);
      expect(
        (
          await sessionsRoute.GET(
            nextReq(`/api/v1/hive/servers/${badId}/research-sessions`),
            serverParams(badId)
          )
        ).status
      ).toBe(404);
    }
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
    expect(mocks.listResearchSessions).not.toHaveBeenCalled();

    mocks.getSnapshot.mockResolvedValueOnce({
      crops: [],
      events: [],
      inventories: [],
      npcs: [],
      server: null,
      state: null,
      warehouses: [],
    });
    expect(
      (
        await snapshotRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
          serverParams()
        )
      ).status
    ).toBe(404);

    mocks.getServer.mockResolvedValueOnce(null);
    expect(
      (
        await sessionsRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
          serverParams()
        )
      ).status
    ).toBe(404);
  });
});
