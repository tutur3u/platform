import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  connection: vi.fn(),
  membership: vi.fn(),
  normalizeWsId: vi.fn(),
  searchMindNodes: vi.fn(),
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
vi.mock('@tuturuuu/mind-core', () => ({
  searchMindNodes: mocks.searchMindNodes,
}));

import { GET } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const context = { params: Promise.resolve({ wsId: 'personal' }) };

describe('Web Mind node search route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      ok: true,
      supabase: {},
      user: { id: USER_ID },
    });
    mocks.normalizeWsId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.searchMindNodes.mockResolvedValue([
      { id: 'node-1', title: 'Roadmap milestone' },
    ]);
  });

  it('returns 401 when unauthenticated', async () => {
    mocks.auth.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });

    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/search'
      ),
      context
    );
    expect(res.status).toBe(401);
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(mocks.searchMindNodes).not.toHaveBeenCalled();
  });

  it('returns 422 on invalid workspace identifier', async () => {
    mocks.normalizeWsId.mockRejectedValue(new Error('invalid'));

    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/invalid/mind/search'
      ),
      { params: Promise.resolve({ wsId: 'invalid' }) }
    );
    expect(res.status).toBe(422);
    expect(mocks.searchMindNodes).not.toHaveBeenCalled();
  });

  it('returns 403 when caller is not a workspace member', async () => {
    mocks.membership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/search'
      ),
      context
    );
    expect(res.status).toBe(403);
    expect(mocks.searchMindNodes).not.toHaveBeenCalled();
  });

  it('returns 400 when optional boardId query param is not a GUID', async () => {
    const res = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/workspaces/personal/mind/search?q=roadmap&boardId=board-9'
      ),
      context
    );
    expect(res.status).toBe(400);
    expect(mocks.searchMindNodes).not.toHaveBeenCalled();
  });

  it('delegates query and valid optional boardId to searchMindNodes', async () => {
    const res = await GET(
      new NextRequest(
        `https://tuturuuu.com/api/v1/workspaces/personal/mind/search?q=roadmap&boardId=${BOARD_ID}`
      ),
      context
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual({
      nodes: [{ id: 'node-1', title: 'Roadmap milestone' }],
    });
    expect(mocks.searchMindNodes).toHaveBeenCalledWith({
      boardId: BOARD_ID,
      q: 'roadmap',
      wsId: WS_ID,
    });
  });
});
