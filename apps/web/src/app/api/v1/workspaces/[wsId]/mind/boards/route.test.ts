import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  connection: vi.fn(),
  createMindBoard: vi.fn(),
  listMindBoards: vi.fn(),
  membership: vi.fn(),
  normalizeWsId: vi.fn(),
  withSessionAuthCalls: [] as Array<unknown>,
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
    mocks.withSessionAuthCalls.push(options);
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
    createMindBoard: mocks.createMindBoard,
    listMindBoards: mocks.listMindBoards,
  };
});

import { GET, POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const supabase = {};
const context = { params: Promise.resolve({ wsId: 'personal' }) };

describe('Web Mind boards route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      ok: true,
      supabase,
      user: { id: USER_ID },
    });
    mocks.normalizeWsId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.listMindBoards.mockResolvedValue([{ id: 'board-1', title: 'Alpha' }]);
    mocks.createMindBoard.mockResolvedValue({ id: 'board-2', title: 'Beta' });
  });

  it('binds recovery to the authenticated actor and normalized workspace', async () => {
    const read = (actor: string) => {
      const headers = { 'X-Mind-Recovery-Actor': actor };
      return GET(
        new NextRequest(
          'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards',
          { headers }
        ),
        context
      );
    };
    const denied = await read('another-account');
    expect(denied.status).toBe(403);
    expect(mocks.listMindBoards).not.toHaveBeenCalled();
    const response = await read(USER_ID);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      recoveryScope: { actorId: USER_ID, workspaceId: WS_ID },
    });
  });

  it('wires handlers through withSessionAuth with allowAppSessionAuth', () => {
    expect(mocks.withSessionAuthCalls).toHaveLength(2);
    for (const options of mocks.withSessionAuthCalls) {
      expect(options).toMatchObject({ allowAppSessionAuth: true });
    }
  });

  it('returns 401 when session authentication fails', async () => {
    mocks.auth.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });

    const getRes = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards'
      ),
      context
    );
    expect(getRes.status).toBe(401);
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(mocks.listMindBoards).not.toHaveBeenCalled();

    const postRes = await POST(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards',
        {
          method: 'POST',
          body: JSON.stringify({ title: 'Beta' }),
        }
      ),
      context
    );
    expect(postRes.status).toBe(401);
    expect(mocks.createMindBoard).not.toHaveBeenCalled();
  });

  it('returns 422 when workspace normalization rejects the identifier', async () => {
    mocks.normalizeWsId.mockRejectedValue(new Error('invalid workspace'));

    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/bad-ws/mind/boards'
      ),
      { params: Promise.resolve({ wsId: 'bad-ws' }) }
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'Invalid workspace identifier' });
    expect(mocks.listMindBoards).not.toHaveBeenCalled();
  });

  it('returns 403 when caller lacks workspace member access', async () => {
    mocks.membership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards'
      ),
      context
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Workspace access denied' });
    expect(mocks.listMindBoards).not.toHaveBeenCalled();
  });

  it('delegates GET and POST to @tuturuuu/mind-core with normalized wsId', async () => {
    const getRes = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards'
      ),
      context
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await getRes.json()).toEqual({
      boards: [{ id: 'board-1', title: 'Alpha' }],
    });
    expect(mocks.listMindBoards).toHaveBeenCalledWith(WS_ID);

    const postRes = await POST(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards',
        {
          method: 'POST',
          body: JSON.stringify({
            title: 'Beta',
            defaultHorizon: 'quarter',
          }),
        }
      ),
      context
    );
    expect(postRes.status).toBe(201);
    expect(await postRes.json()).toEqual({
      board: { id: 'board-2', title: 'Beta' },
    });
    expect(mocks.createMindBoard).toHaveBeenCalledWith({
      input: { title: 'Beta', defaultHorizon: 'quarter' },
      userId: USER_ID,
      wsId: WS_ID,
    });
  });

  it('rejects malformed or invalid board creation payloads with 400', async () => {
    for (const body of ['{', JSON.stringify({ title: '   ' })]) {
      const res = await POST(
        new NextRequest(
          'https://tuturuuu.com/api/v1/workspaces/personal/mind/boards',
          {
            method: 'POST',
            body,
          }
        ),
        context
      );
      expect(res.status).toBe(400);
    }
    expect(mocks.createMindBoard).not.toHaveBeenCalled();
  });
});
