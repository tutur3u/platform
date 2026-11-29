import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applyMindAiPatch: vi.fn(),
  auth: vi.fn(),
  membership: vi.fn(),
  normalizeWsId: vi.fn(),
}));

vi.mock('server-only', () => ({}));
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
    applyMindAiPatch: mocks.applyMindAiPatch,
  };
});

import { POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const PATCH_ID = '33333333-3333-4333-8333-333333333333';

const appliedPatch = {
  id: PATCH_ID,
  status: 'applied',
  appliedBy: USER_ID,
};

const routeCtx = {
  params: Promise.resolve({ wsId: 'personal', patchId: PATCH_ID }),
};

function makeReq(body?: string) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/workspaces/personal/mind/ai/patches/${PATCH_ID}/apply`,
    { method: 'POST', body }
  );
}

describe('Mind AI patch apply route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      ok: true,
      supabase: { tag: 'user-client' },
      user: { id: USER_ID },
    });
    mocks.normalizeWsId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.applyMindAiPatch.mockResolvedValue(appliedPatch);
  });

  it('enforces 401 signed-out, 422 invalid workspace, and 403 non-member/guest without applying patches', async () => {
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect((await POST(makeReq(), routeCtx)).status).toBe(401);

    mocks.normalizeWsId.mockRejectedValueOnce(new Error('private ws error'));
    const badWs = await POST(makeReq(), {
      params: Promise.resolve({ wsId: 'invalid', patchId: PATCH_ID }),
    });
    expect(badWs.status).toBe(422);
    const badWsBody = await badWs.json();
    expect(badWsBody).toEqual({ error: 'Invalid workspace identifier' });
    expect(JSON.stringify(badWsBody)).not.toContain('private ws');

    mocks.membership.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    const nonMember = await POST(makeReq(), routeCtx);
    expect(nonMember.status).toBe(403);
    expect(await nonMember.json()).toEqual({
      error: 'Workspace access denied',
    });

    mocks.membership.mockResolvedValueOnce({
      ok: false,
      error: 'membership_type_mismatch',
    });
    const guest = await POST(makeReq(), routeCtx);
    expect(guest.status).toBe(403);
    expect(await guest.json()).toEqual({ error: 'Workspace access denied' });

    expect(mocks.applyMindAiPatch).not.toHaveBeenCalled();
  });

  it('rejects malformed patchId and enforces payload cap via withMindWorkspaceAuth options', async () => {
    const badId = await POST(makeReq(), {
      params: Promise.resolve({ wsId: 'personal', patchId: 'not-a-guid' }),
    });
    expect(badId.status).toBe(400);
    expect(await badId.json()).toEqual({
      error: 'Invalid Mind patch identifier',
    });
    expect(mocks.applyMindAiPatch).not.toHaveBeenCalled();

    // Verify withSessionAuth receives bounded payload size (1 MiB default)
    expect(mocks.auth).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({ maxPayloadSize: 1024 * 1024 })
    );
  });

  it('returns 404 when a patch is missing or belongs to another workspace, and masks internal errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.applyMindAiPatch.mockResolvedValueOnce(null);
    const missing = await POST(makeReq(), routeCtx);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Mind patch not found' });

    mocks.applyMindAiPatch.mockRejectedValueOnce(
      new Error('Mind patch not found')
    );
    const thrownNotFound = await POST(makeReq(), routeCtx);
    expect(thrownNotFound.status).toBe(404);
    expect(await thrownNotFound.json()).toEqual({
      error: 'Mind patch not found',
    });

    mocks.applyMindAiPatch.mockRejectedValueOnce(
      new Error('database role secret_admin failed')
    );
    const errRes = await POST(makeReq(), routeCtx);
    expect(errRes.status).toBe(500);
    const errBody = await errRes.json();
    expect(errBody).toEqual({ error: 'Failed to apply Mind AI patch' });
    expect(JSON.stringify(errBody)).not.toContain('secret_admin');
  });

  it('applies patch scoped to normalized workspace and session user, ignoring any body overrides', async () => {
    mocks.normalizeWsId.mockResolvedValue(OTHER_WS_ID);

    const res = await POST(
      makeReq(
        JSON.stringify({
          wsId: WS_ID,
          userId: '00000000-0000-4000-8000-000000000000',
        })
      ),
      { params: Promise.resolve({ wsId: OTHER_WS_ID, patchId: PATCH_ID }) }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ patch: appliedPatch });
    expect(mocks.applyMindAiPatch).toHaveBeenCalledWith({
      patchId: PATCH_ID,
      userId: USER_ID,
      wsId: OTHER_WS_ID,
    });
  });
});
