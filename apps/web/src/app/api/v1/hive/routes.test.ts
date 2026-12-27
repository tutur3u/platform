import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buildPlan: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  getAccessRequest: vi.fn(),
  getMember: vi.fn(),
  getMindSnapshot: vi.fn(),
  getPersonalWsId: vi.fn(),
  getServer: vi.fn(),
  getSnapshot: vi.fn(),
  listResearchSessions: vi.fn(),
  listServers: vi.fn(),
  materialize: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  upsertAccessRequest: vi.fn(),
  verifyMembership: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

vi.mock('@tuturuuu/mind-core', () => ({
  getMindBoardGraphSnapshot: (...args: unknown[]) =>
    mocks.getMindSnapshot(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: (...args: unknown[]) =>
    mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: (...args: unknown[]) =>
    mocks.verifyMembership(...args),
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

vi.mock('@/lib/hive/labs-mind-simulation', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/hive/labs-mind-simulation')>();
  return {
    ...actual,
    buildHiveMindSimulationPlan: (...args: unknown[]) =>
      mocks.buildPlan(...args),
    getHivePersonalWorkspaceId: (...args: unknown[]) =>
      mocks.getPersonalWsId(...args),
    materializeHiveMindSimulation: (...args: unknown[]) =>
      mocks.materialize(...args),
  };
});

import * as accessMeRoute from './access-requests/me/route';
import * as mindSimRoute from './servers/[serverId]/mind-simulations/route';
import * as sessionsRoute from './servers/[serverId]/research-sessions/route';
import * as snapshotRoute from './servers/[serverId]/route';
import * as serversRoute from './servers/route';

const SERVER_ID = '10000000-0000-4000-8000-000000000001';
const MISSING_SERVER_ID = '10000000-0000-4000-8000-000000000099';
const BOARD_ID = '20000000-0000-4000-8000-000000000001';
const WS_ID = '30000000-0000-4000-8000-000000000001';
const OTHER_WS_ID = '30000000-0000-4000-8000-000000000002';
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
  mocks.createAdminClient.mockResolvedValue({
    from: vi.fn((table: string) => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue(
            table === 'hive_members'
              ? {
                  data: role === 'member' ? { enabled: true } : null,
                  error: null,
                }
              : {
                  data:
                    role === 'admin'
                      ? { allow_role_management: true, enabled: true }
                      : null,
                  error: null,
                }
          ),
        })),
      })),
    })),
  });
}

function nextReq(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown
): NextRequest {
  return new NextRequest(`https://tuturuuu.com${path}`, {
    method,
    ...(body !== undefined && {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  });
}

function serverParams(serverId = SERVER_ID) {
  return { params: Promise.resolve({ serverId }) };
}

beforeEach(() => {
  vi.clearAllMocks();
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
  mocks.normalizeWorkspaceId.mockResolvedValue(WS_ID);
  mocks.getPersonalWsId.mockResolvedValue(WS_ID);
  mocks.verifyMembership.mockResolvedValue({ ok: true });
  mocks.getMindSnapshot.mockResolvedValue({
    board: { id: BOARD_ID, title: 'Roadmap' },
    edges: [{ id: 'e1' }],
    nodes: [{ id: 'n1' }, { id: 'n2' }],
  });
  mocks.buildPlan.mockReturnValue({
    agents: [{ sourceNodeId: 'n1' }, { sourceNodeId: 'n2' }],
    pairs: [{ sourceNodeId: 'n1', targetNodeId: 'n2' }],
  });
  mocks.materialize.mockResolvedValue({
    agents: [{ npcId: 'npc-1' }, { npcId: 'npc-2' }],
    npcRows: [
      {
        backstory: '',
        backstory_enabled: true,
        custom_prompt_enabled: true,
        id: 'npc-1',
        memory_enabled: true,
        model: 'gemini-2.5-flash-lite',
        name: 'Ada',
        position: { x: 0, y: 1, z: 0 },
        role: 'goal agent',
        server_id: SERVER_ID,
        settings: {},
        status: 'active',
        system_prompt: '',
      },
    ],
    pairs: [{ sourceNpcId: 'npc-1', targetNpcId: 'npc-2' }],
    workflow: { id: 'wf-1' },
  });
});

describe('Web Labs Hive routes — access boundaries', () => {
  it('exposes only the read/write methods Labs requires', () => {
    expect('POST' in serversRoute).toBe(false);
    expect('PATCH' in snapshotRoute).toBe(false);
    expect('DELETE' in snapshotRoute).toBe(false);
    expect('POST' in sessionsRoute).toBe(false);
  });

  it('rejects unauthenticated requests with 401 across all five routes', async () => {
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
      mindSimRoute.POST(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}/mind-simulations`, 'POST', {
          boardId: BOARD_ID,
          workspaceId: WS_ID,
        }),
        serverParams()
      ),
    ]);

    for (const res of responses) expect(res.status).toBe(401);
    expect(mocks.listServers).not.toHaveBeenCalled();
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
    expect(mocks.listResearchSessions).not.toHaveBeenCalled();
    expect(mocks.materialize).not.toHaveBeenCalled();
  });

  it('rejects a signed-in user without Hive access on server routes and allows self access-requests', async () => {
    stubAuth('no-hive');

    const [serversRes, snapRes, sessionsRes, simRes] = await Promise.all([
      serversRoute.GET(nextReq('/api/v1/hive/servers')),
      snapshotRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
        serverParams()
      ),
      sessionsRoute.GET(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
        serverParams()
      ),
      mindSimRoute.POST(
        nextReq(`/api/v1/hive/servers/${SERVER_ID}/mind-simulations`, 'POST', {
          boardId: BOARD_ID,
          workspaceId: WS_ID,
        }),
        serverParams()
      ),
    ]);
    for (const res of [serversRes, snapRes, sessionsRes, simRes]) {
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

  it('rejects writes from a read-only Hive member with 403 while allowing reads', async () => {
    stubAuth('member');

    expect(
      (await serversRoute.GET(nextReq('/api/v1/hive/servers'))).status
    ).toBe(200);
    expect(
      (
        await snapshotRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}`),
          serverParams()
        )
      ).status
    ).toBe(200);
    expect(
      (
        await sessionsRoute.GET(
          nextReq(`/api/v1/hive/servers/${SERVER_ID}/research-sessions`),
          serverParams()
        )
      ).status
    ).toBe(200);

    const writeRes = await mindSimRoute.POST(
      nextReq(`/api/v1/hive/servers/${SERVER_ID}/mind-simulations`, 'POST', {
        boardId: BOARD_ID,
        workspaceId: WS_ID,
      }),
      serverParams()
    );
    expect(writeRes.status).toBe(403);
    expect(mocks.getMindSnapshot).not.toHaveBeenCalled();
    expect(mocks.materialize).not.toHaveBeenCalled();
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

    stubAuth('admin');
    expect(
      (
        await mindSimRoute.POST(
          nextReq('/api/v1/hive/servers/not-a-uuid/mind-simulations', 'POST', {
            boardId: BOARD_ID,
            workspaceId: WS_ID,
          }),
          serverParams('not-a-uuid')
        )
      ).status
    ).toBe(404);

    mocks.getServer.mockResolvedValueOnce(null);
    expect(
      (
        await mindSimRoute.POST(
          nextReq(
            `/api/v1/hive/servers/${MISSING_SERVER_ID}/mind-simulations`,
            'POST',
            {
              boardId: BOARD_ID,
              workspaceId: WS_ID,
            }
          ),
          serverParams(MISSING_SERVER_ID)
        )
      ).status
    ).toBe(404);
    expect(mocks.materialize).not.toHaveBeenCalled();
  });

  it('rejects Mind simulation import from another workspace with 403 and succeeds for an authorized admin', async () => {
    stubAuth('admin');
    mocks.normalizeWorkspaceId.mockResolvedValueOnce(OTHER_WS_ID);
    mocks.verifyMembership.mockResolvedValueOnce({ ok: false });

    const forbidden = await mindSimRoute.POST(
      nextReq(`/api/v1/hive/servers/${SERVER_ID}/mind-simulations`, 'POST', {
        boardId: BOARD_ID,
        workspaceId: OTHER_WS_ID,
      }),
      serverParams()
    );
    expect(forbidden.status).toBe(403);
    expect(mocks.getMindSnapshot).not.toHaveBeenCalled();
    expect(mocks.materialize).not.toHaveBeenCalled();

    const created = await mindSimRoute.POST(
      nextReq(`/api/v1/hive/servers/${SERVER_ID}/mind-simulations`, 'POST', {
        boardId: BOARD_ID,
        workspaceId: WS_ID,
      }),
      serverParams()
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      mindBoard: { edgeCount: 1, id: BOARD_ID, nodeCount: 2, title: 'Roadmap' },
      summary: { agents: 2, pairs: 1 },
      workflow: { id: 'wf-1' },
    });
  });
});
