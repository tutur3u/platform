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

function stubAuth(role: 'none' | 'no-hive' | 'member' | 'admin') {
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
    role === 'member'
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
              role === 'admin'
                ? { allow_role_management: true, enabled: true }
                : null,
            error: null,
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
  mocks.upsertAccessRequest.mockResolvedValue({
    created_at: '2026-12-28T00:00:00Z',
    email: 'no-hive@example.com',
    id: 'req-1',
    note: 'Research',
    requested_at: '2026-12-28T00:00:00Z',
    resolution_note: null,
    resolved_at: null,
    resolved_by: null,
    status: 'pending',
    updated_at: '2026-12-28T00:00:00Z',
    user_id: USER_ID,
  });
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

describe('Web Labs Hive routes — access boundaries', () => {
  it('exposes only the methods Labs requires', () => {
    expect('POST' in serversRoute).toBe(false);
    expect('PATCH' in snapshotRoute).toBe(false);
    expect('DELETE' in snapshotRoute).toBe(false);
    expect('POST' in sessionsRoute).toBe(false);
  });

  it('rejects unauthenticated requests with 401 across every route', async () => {
    stubAuth('none');

    const responses = await Promise.all([
      accessMeRoute.GET(nextReq('/api/v1/hive/access-requests/me')),
      accessMeRoute.POST(
        nextReq('/api/v1/hive/access-requests/me', 'POST', { note: 'hi' })
      ),
      serversRoute.GET(nextReq('/api/v1/hive/servers')),
      snapshotRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
        serverParams()
      ),
      sessionsRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
        serverParams()
      ),
    ]);

    for (const res of responses) expect(res.status).toBe(401);
    expect(mocks.listServers).not.toHaveBeenCalled();
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
    expect(mocks.listResearchSessions).not.toHaveBeenCalled();
  });

  it('rejects a signed-in user without Hive access on server routes and allows self access-requests', async () => {
    stubAuth('no-hive');

    const [serversRes, snapRes, sessionsRes] = await Promise.all([
      serversRoute.GET(nextReq('/api/v1/hive/servers')),
      snapshotRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
        serverParams()
      ),
      sessionsRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
        serverParams()
      ),
    ]);
    for (const res of [serversRes, snapRes, sessionsRes]) {
      expect(res.status).toBe(403);
    }

    const meGet = await accessMeRoute.GET(
      nextReq('/api/v1/hive/access-requests/me')
    );
    expect(meGet.status).toBe(200);
    expect(await meGet.json()).toMatchObject({
      hasAccess: false,
      status: 'none',
    });

    const mePost = await accessMeRoute.POST(
      nextReq('/api/v1/hive/access-requests/me', 'POST', { note: 'Research' })
    );
    expect(mePost.status).toBe(200);
    expect(await mePost.json()).toMatchObject({
      hasAccess: false,
      status: 'pending',
    });

    const badPost = await accessMeRoute.POST(
      nextReq('/api/v1/hive/access-requests/me', 'POST', { note: 123 })
    );
    expect(badPost.status).toBe(400);
  });

  it('lets an enabled Labs member and a platform admin read', async () => {
    stubAuth('member');

    for (const role of ['member', 'admin'] as const) {
      stubAuth(role);
      const responses = await Promise.all([
        serversRoute.GET(nextReq('/api/v1/hive/servers')),
        snapshotRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
          serverParams()
        ),
        sessionsRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
          serverParams()
        ),
      ]);
      for (const res of responses) expect(res.status).toBe(200);

      const me = await accessMeRoute.GET(
        nextReq('/api/v1/hive/access-requests/me')
      );
      expect(await me.json()).toMatchObject({
        hasAccess: true,
        status: 'approved',
      });
    }
    expect(mocks.upsertAccessRequest).not.toHaveBeenCalled();
  });

  it('keeps a website session that carries another app cookie', async () => {
    stubAuth('member');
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
    stubAuth('member');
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

  it('refuses a suspended member', async () => {
    stubAuth('member');
    mocks.isSuspended.mockResolvedValue(true);

    const res = await serversRoute.GET(nextReq('/api/v1/hive/servers'));

    expect(res.status).toBe(403);
    expect(mocks.listServers).not.toHaveBeenCalled();
  });

  it('returns bytea CRDT columns as base64', async () => {
    stubAuth('member');
    mocks.getSnapshot.mockResolvedValueOnce({
      crops: [],
      events: [],
      inventories: [],
      npcs: [],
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
    });
  });

  it('rejects malformed, missing, and hidden server IDs with 404 before querying data', async () => {
    stubAuth('member');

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
      server: { ...enabledServer, enabled: false },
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

    mocks.getServer.mockResolvedValueOnce({ ...enabledServer, enabled: false });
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
