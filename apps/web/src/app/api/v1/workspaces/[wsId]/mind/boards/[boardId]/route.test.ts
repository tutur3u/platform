import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  archiveMindBoard: vi.fn(),
  auth: vi.fn(),
  connection: vi.fn(),
  getMindBoardSnapshot: vi.fn(),
  membership: vi.fn(),
  normalizeWsId: vi.fn(),
  updateMindBoard: vi.fn(),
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
    archiveMindBoard: mocks.archiveMindBoard,
    getMindBoardSnapshot: mocks.getMindBoardSnapshot,
    updateMindBoard: mocks.updateMindBoard,
  };
});

import { DELETE, GET, PATCH } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const context = {
  params: Promise.resolve({ wsId: 'personal', boardId: BOARD_ID }),
};

describe('Web Mind single board route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      ok: true,
      supabase: {},
      user: { id: USER_ID },
    });
    mocks.normalizeWsId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.getMindBoardSnapshot.mockResolvedValue({
      board: { id: BOARD_ID, title: 'Board' },
      nodes: [],
      edges: [],
    });
    mocks.updateMindBoard.mockResolvedValue({
      id: BOARD_ID,
      title: 'Renamed',
    });
    mocks.archiveMindBoard.mockResolvedValue({
      id: BOARD_ID,
      status: 'archived',
    });
  });

  it('enforces authentication (401), invalid workspace (422), membership (403), and GUID boardId (400)', async () => {
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect(
      (
        await GET(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`
          ),
          context
        )
      ).status
    ).toBe(401);

    mocks.normalizeWsId.mockRejectedValueOnce(new Error('invalid'));
    expect(
      (
        await PATCH(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/invalid/mind/boards/${BOARD_ID}`,
            { method: 'PATCH', body: JSON.stringify({ title: 'Renamed' }) }
          ),
          { params: Promise.resolve({ wsId: 'invalid', boardId: BOARD_ID }) }
        )
      ).status
    ).toBe(422);

    mocks.membership.mockResolvedValueOnce({
      ok: false,
      error: 'membership_type_mismatch',
    });
    expect(
      (
        await DELETE(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`,
            { method: 'DELETE' }
          ),
          context
        )
      ).status
    ).toBe(403);

    expect(
      (
        await GET(
          new NextRequest(
            'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/not-a-uuid'
          ),
          {
            params: Promise.resolve({
              wsId: 'personal',
              boardId: 'not-a-uuid',
            }),
          }
        )
      ).status
    ).toBe(400);

    expect(mocks.getMindBoardSnapshot).not.toHaveBeenCalled();
    expect(mocks.updateMindBoard).not.toHaveBeenCalled();
    expect(mocks.archiveMindBoard).not.toHaveBeenCalled();
  });

  it('delegates GET, PATCH, and DELETE to @tuturuuu/mind-core', async () => {
    const getRes = await GET(
      new NextRequest(
        `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`
      ),
      context
    );
    expect(getRes.status).toBe(200);
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(mocks.getMindBoardSnapshot).toHaveBeenCalledWith(WS_ID, BOARD_ID);

    const patchRes = await PATCH(
      new NextRequest(
        `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`,
        { method: 'PATCH', body: JSON.stringify({ title: 'Renamed' }) }
      ),
      context
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toEqual({
      board: { id: BOARD_ID, title: 'Renamed' },
    });
    expect(mocks.updateMindBoard).toHaveBeenCalledWith({
      boardId: BOARD_ID,
      input: { title: 'Renamed' },
      wsId: WS_ID,
    });

    const deleteRes = await DELETE(
      new NextRequest(
        `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`,
        { method: 'DELETE' }
      ),
      context
    );
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({
      board: { id: BOARD_ID, status: 'archived' },
    });
    expect(mocks.archiveMindBoard).toHaveBeenCalledWith(WS_ID, BOARD_ID);
  });

  it('returns 404 when the requested board does not exist in the workspace', async () => {
    mocks.getMindBoardSnapshot.mockResolvedValue(null);
    mocks.updateMindBoard.mockResolvedValue(null);
    mocks.archiveMindBoard.mockResolvedValue(null);

    expect(
      (
        await GET(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`
          ),
          context
        )
      ).status
    ).toBe(404);
    expect(
      (
        await PATCH(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`,
            { method: 'PATCH', body: JSON.stringify({ title: 'Renamed' }) }
          ),
          context
        )
      ).status
    ).toBe(404);
    expect(
      (
        await DELETE(
          new NextRequest(
            `https://tuturuuu.com/api/v1/workspaces/personal/mind/boards/${BOARD_ID}`,
            { method: 'DELETE' }
          ),
          context
        )
      ).status
    ).toBe(404);
  });
});
