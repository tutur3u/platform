import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  connection: vi.fn(),
  getMindBoardGraphSnapshot: vi.fn(),
  membership: vi.fn(),
  normalizeWsId: vi.fn(),
  saveMindGraph: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: mocks.connection,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (
      request: NextRequest,
      context: { supabase: unknown; user: { id: string } },
      params: unknown
    ) => Promise<NextResponse> | NextResponse,
    options?: unknown
  ) => {
    return async (
      request: NextRequest,
      routeContext?: { params?: Promise<unknown> | unknown }
    ) => {
      const auth = await mocks.auth(request, options);
      if (!auth.ok) return auth.response;
      const params = await routeContext?.params;
      return handler(request, auth, params);
    };
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalizeWsId,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@tuturuuu/mind-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tuturuuu/mind-core')>();
  return {
    ...actual,
    getMindBoardGraphSnapshot: mocks.getMindBoardGraphSnapshot,
    saveMindGraph: mocks.saveMindGraph,
  };
});

import { GET, PUT } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const NODE_ID = '44444444-4444-4444-8444-444444444444';
const EDGE_ID = '55555555-5555-4555-8555-555555555555';

const validGraph = {
  nodes: [
    {
      id: NODE_ID,
      title: 'Milestone',
      positionX: 10,
      positionY: 20,
    },
  ],
  edges: [
    {
      id: EDGE_ID,
      sourceNodeId: NODE_ID,
      targetNodeId: NODE_ID,
    },
  ],
};

const snapshot = {
  board: { id: BOARD_ID, title: 'Roadmap' },
  nodes: validGraph.nodes,
  edges: validGraph.edges,
};

const routeCtx = {
  params: Promise.resolve({ wsId: 'personal', boardId: BOARD_ID }),
};

function makeReq(method: 'GET' | 'PUT', body?: string, headers?: HeadersInit) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}/graph`,
    { method, body, headers }
  );
}

describe('Mind board graph route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      ok: true,
      supabase: { tag: 'user-client' },
      user: { id: USER_ID },
    });
    mocks.normalizeWsId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.getMindBoardGraphSnapshot.mockResolvedValue(snapshot);
    mocks.saveMindGraph.mockResolvedValue(snapshot);
  });

  it('binds recovery to the authenticated actor and normalized workspace', async () => {
    const read = (actor: string) => {
      const headers = { 'X-Mind-Recovery-Actor': actor };
      return GET(makeReq('GET', undefined, headers), routeCtx);
    };
    const denied = await read('another-account');
    expect(denied.status).toBe(403);
    expect(mocks.getMindBoardGraphSnapshot).not.toHaveBeenCalled();
    const response = await read(USER_ID);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      recoveryScope: { actorId: USER_ID, workspaceId: WS_ID },
    });
  });

  it('enforces 401 signed-out, 422 invalid workspace, and 403 non-member/guest on GET and PUT', async () => {
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect((await GET(makeReq('GET'), routeCtx)).status).toBe(401);

    mocks.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect(
      (await PUT(makeReq('PUT', JSON.stringify(validGraph)), routeCtx)).status
    ).toBe(401);

    mocks.normalizeWsId.mockRejectedValueOnce(
      new Error('sensitive lookup err')
    );
    const badWs = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: 'invalid', boardId: BOARD_ID }),
    });
    expect(badWs.status).toBe(422);
    const badWsBody = await badWs.json();
    expect(badWsBody).toEqual({ error: 'Invalid workspace identifier' });
    expect(JSON.stringify(badWsBody)).not.toContain('sensitive');

    mocks.membership.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    const nonMember = await GET(makeReq('GET'), routeCtx);
    expect(nonMember.status).toBe(403);
    expect(await nonMember.json()).toEqual({
      error: 'Workspace access denied',
    });

    mocks.membership.mockResolvedValueOnce({
      ok: false,
      error: 'membership_type_mismatch',
    });
    const guest = await PUT(
      makeReq('PUT', JSON.stringify(validGraph)),
      routeCtx
    );
    expect(guest.status).toBe(403);
    expect(await guest.json()).toEqual({ error: 'Workspace access denied' });

    expect(mocks.getMindBoardGraphSnapshot).not.toHaveBeenCalled();
    expect(mocks.saveMindGraph).not.toHaveBeenCalled();
  });

  it('validates boardId GUID, malformed JSON, oversized body (413), invalid schema, and strips unexpected fields', async () => {
    const badGetId = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: 'personal', boardId: 'not-a-guid' }),
    });
    expect(badGetId.status).toBe(400);
    expect(await badGetId.json()).toEqual({
      error: 'Invalid Mind board identifier',
    });

    const badPutId = await PUT(makeReq('PUT', JSON.stringify(validGraph)), {
      params: Promise.resolve({ wsId: 'personal', boardId: 'not-a-guid' }),
    });
    expect(badPutId.status).toBe(400);

    const malformedJson = await PUT(makeReq('PUT', '{bad'), routeCtx);
    expect(malformedJson.status).toBe(400);
    expect(await malformedJson.json()).toEqual({
      error: 'Invalid Mind graph payload',
    });

    const oversizedHeader = await PUT(
      makeReq('PUT', JSON.stringify(validGraph), {
        'content-length': String(2 * 1024 * 1024 + 1),
      }),
      routeCtx
    );
    expect(oversizedHeader.status).toBe(413);
    expect(await oversizedHeader.json()).toEqual({
      error: 'Request body exceeds limit',
    });

    const oversizedStream = await PUT(
      makeReq('PUT', JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024 + 64) })),
      routeCtx
    );
    expect(oversizedStream.status).toBe(413);

    const badNode = await PUT(
      makeReq(
        'PUT',
        JSON.stringify({
          nodes: [{ id: 'bad', title: '', positionX: 0, positionY: 0 }],
          edges: [],
        })
      ),
      routeCtx
    );
    expect(badNode.status).toBe(400);
    expect(await badNode.json()).toMatchObject({
      error: 'Invalid Mind graph payload',
    });
    expect(mocks.saveMindGraph).not.toHaveBeenCalled();

    // Unexpected top-level and node fields must be stripped before reaching mind-core
    const res = await PUT(
      makeReq(
        'PUT',
        JSON.stringify({
          ...validGraph,
          wsId: OTHER_WS_ID,
          boardId: '00000000-0000-4000-8000-000000000000',
          nodes: [{ ...validGraph.nodes[0], wsId: OTHER_WS_ID }],
        })
      ),
      routeCtx
    );
    expect(res.status).toBe(200);
    expect(mocks.saveMindGraph).toHaveBeenCalledWith({
      boardId: BOARD_ID,
      input: validGraph,
      wsId: WS_ID,
    });
  });

  it('returns 404 for cross-workspace missing boards and masks internal errors without leaking details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.getMindBoardGraphSnapshot.mockResolvedValueOnce(null);
    const missingGet = await GET(makeReq('GET'), routeCtx);
    expect(missingGet.status).toBe(404);
    expect(await missingGet.json()).toEqual({ error: 'Mind board not found' });

    mocks.saveMindGraph.mockResolvedValueOnce(null);
    const missingPut = await PUT(
      makeReq('PUT', JSON.stringify(validGraph)),
      routeCtx
    );
    expect(missingPut.status).toBe(404);
    expect(await missingPut.json()).toEqual({ error: 'Mind board not found' });

    mocks.getMindBoardGraphSnapshot.mockRejectedValueOnce(
      new Error('pg relation mind_nodes secret')
    );
    const getErr = await GET(makeReq('GET'), routeCtx);
    expect(getErr.status).toBe(500);
    const getErrBody = await getErr.json();
    expect(getErrBody).toEqual({
      error: 'Failed to load Mind graph snapshot',
    });
    expect(JSON.stringify(getErrBody)).not.toContain('mind_nodes');

    mocks.saveMindGraph.mockRejectedValueOnce(
      new Error('secret db constraint')
    );
    const putErr = await PUT(
      makeReq('PUT', JSON.stringify(validGraph)),
      routeCtx
    );
    expect(putErr.status).toBe(500);
    const putErrBody = await putErr.json();
    expect(putErrBody).toEqual({ error: 'Failed to save Mind graph' });
    expect(JSON.stringify(putErrBody)).not.toContain('constraint');
  });

  it('returns exact snapshot shapes with workspace scoping on GET and PUT', async () => {
    mocks.normalizeWsId.mockResolvedValue(OTHER_WS_ID);

    const getRes = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: OTHER_WS_ID, boardId: BOARD_ID }),
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(await getRes.json()).toEqual(snapshot);
    expect(mocks.getMindBoardGraphSnapshot).toHaveBeenCalledWith(
      OTHER_WS_ID,
      BOARD_ID
    );

    const putRes = await PUT(makeReq('PUT', JSON.stringify(validGraph)), {
      params: Promise.resolve({ wsId: OTHER_WS_ID, boardId: BOARD_ID }),
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual(snapshot);
    expect(mocks.saveMindGraph).toHaveBeenCalledWith({
      boardId: BOARD_ID,
      input: validGraph,
      wsId: OTHER_WS_ID,
    });
  });
});
