import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MeetShortLinkRepository,
  MeetShortLinkRow,
} from '@/lib/meet-short-links/service';

const state = vi.hoisted(() => ({
  adminClient: vi.fn(),
  auth: vi.fn(),
  hostTier: vi.fn(),
  isStaff: vi.fn(),
  isWsAdmin: vi.fn(),
  meetingRow: {
    id: '33333333-3333-4333-8333-333333333333',
    creator_id: '22222222-2222-4222-8222-222222222222',
    time: null as string | null,
  } as { id: string; creator_id: string; time: string | null } | null,
  member: vi.fn(),
  normalizeWsId: vi.fn(),
  repo: null as MeetShortLinkRepository | null,
  verifiedAuthUser: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: state.auth,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: state.normalizeWsId,
  verifyWorkspaceMembershipType: state.member,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: state.adminClient,
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: state.verifiedAuthUser,
}));
vi.mock('@tuturuuu/utils/email/staff-session', () => ({
  isVerifiedTuturuuuStaffSession: state.isStaff,
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  isVerifiedMeetCreator: async () => false,
  getHostMeetingTier: state.hostTier,
}));
vi.mock('@/lib/meet-short-links/supabase-repository', () => ({
  createSupabaseMeetShortLinkRepository: () => state.repo!,
}));

import { DELETE, PATCH } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '88888888-8888-4888-8888-888888888888';
const MEETING_ID = '33333333-3333-4333-8333-333333333333';
const LINK_ID = '44444444-4444-4444-8444-444444444444';
const FOREIGN_LINK_ID = '55555555-5555-4555-8555-555555555555';

const FUTURE_EXPIRY = new Date(Date.now() + 86_400_000 * 30).toISOString();

function createFakeRepo(seed: MeetShortLinkRow[]): MeetShortLinkRepository {
  const rows = [...seed];
  return {
    list: vi.fn(async () => rows.map((r) => ({ ...r }))),
    purgeExpired: vi.fn(async () => {}),
    clicks: vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, 5]))
    ),
    insert: vi.fn(async () => 'taken' as const),
    update: vi.fn(async (id, _meetingId, patch) => {
      const target = rows.find((r) => r.id === id);
      if (!target) return null;
      if (patch.slug) target.slug = patch.slug;
      if (patch.expiresAt) target.expiresAt = patch.expiresAt;
      return { ...target };
    }),
    remove: vi.fn(async (id) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) return false;
      rows.splice(idx, 1);
      return true;
    }),
    recentActions: vi.fn(async () => 0),
    audit: vi.fn(async () => {}),
  };
}

function makeReq(method: 'PATCH' | 'DELETE', body?: string) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/workspaces/personal/meetings/${MEETING_ID}/short-links/${LINK_ID}`,
    { method, body }
  );
}

const routeCtx = {
  params: Promise.resolve({
    wsId: 'personal',
    meetingId: MEETING_ID,
    linkId: LINK_ID,
  }),
};

describe('Workspace meeting single short-link route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_SHORT_LINKS_ENABLED', 'true');
    state.meetingRow = { id: MEETING_ID, creator_id: ACTOR_ID, time: null };
    state.repo = createFakeRepo([
      {
        id: LINK_ID,
        slug: 'old-slug',
        kind: 'vanity',
        creatorId: ACTOR_ID,
        expiresAt: FUTURE_EXPIRY,
      },
    ]);
    state.auth.mockResolvedValue({
      ok: true,
      supabase: { tag: 'user-client' },
      user: { id: ACTOR_ID },
    });
    state.normalizeWsId.mockResolvedValue(WS_ID);
    state.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    state.verifiedAuthUser.mockResolvedValue({ id: ACTOR_ID });
    state.isStaff.mockReturnValue(true);
    state.hostTier.mockResolvedValue('PRO');
    state.isWsAdmin.mockResolvedValue({ data: false, error: null });
    state.adminClient.mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: state.meetingRow,
                error: null,
              }),
            }),
          }),
        }),
      }),
      rpc: state.isWsAdmin,
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enforces 401 signed-out and 403 non-member on PATCH and DELETE without admin calls', async () => {
    state.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect(
      (
        await PATCH(
          makeReq('PATCH', JSON.stringify({ slug: 'new-slug' })),
          routeCtx
        )
      ).status
    ).toBe(401);

    state.member.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    const nonMember = await DELETE(makeReq('DELETE'), routeCtx);
    expect(nonMember.status).toBe(403);
    expect(await nonMember.json()).toEqual({
      error: 'Workspace access denied',
    });

    expect(state.adminClient).not.toHaveBeenCalled();
  });

  it('enforces staff ownership on vanity PATCH/DELETE and manager permission on generated DELETE', async () => {
    // Non-staff cannot rename a vanity slug
    state.isStaff.mockReturnValueOnce(false);
    const nonStaffPatch = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'renamed-slug' })),
      routeCtx
    );
    expect(nonStaffPatch.status).toBe(403);
    expect(await nonStaffPatch.json()).toEqual({
      error: 'staff_only',
      code: 'staff_only',
    });

    // Different staff member cannot rename or delete another creator's vanity slug
    state.repo = createFakeRepo([
      {
        id: LINK_ID,
        slug: 'other-staff-slug',
        kind: 'vanity',
        creatorId: OTHER_USER_ID,
        expiresAt: FUTURE_EXPIRY,
      },
    ]);
    const otherOwnerPatch = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'hijack-slug' })),
      routeCtx
    );
    expect(otherOwnerPatch.status).toBe(403);
    expect(await otherOwnerPatch.json()).toEqual({
      error: 'forbidden',
      code: 'forbidden',
    });

    const otherOwnerDelete = await DELETE(makeReq('DELETE'), routeCtx);
    expect(otherOwnerDelete.status).toBe(403);
    expect(await otherOwnerDelete.json()).toEqual({
      error: 'forbidden',
      code: 'forbidden',
    });

    // Verified staff without a meeting management role cannot delete either kind.
    state.meetingRow = {
      id: MEETING_ID,
      creator_id: OTHER_USER_ID,
      time: null,
    };
    state.repo = createFakeRepo([
      {
        id: LINK_ID,
        slug: 'own-vanity',
        kind: 'vanity',
        creatorId: ACTOR_ID,
        expiresAt: FUTURE_EXPIRY,
      },
    ]);
    expect((await DELETE(makeReq('DELETE'), routeCtx)).status).toBe(403);
    expect(state.repo.remove).not.toHaveBeenCalled();

    state.repo = createFakeRepo([
      {
        id: LINK_ID,
        slug: 'meet/Abc1234',
        kind: 'generated',
        creatorId: OTHER_USER_ID,
        expiresAt: FUTURE_EXPIRY,
      },
    ]);
    const nonManagerDelete = await DELETE(makeReq('DELETE'), routeCtx);
    expect(nonManagerDelete.status).toBe(403);
    expect(await nonManagerDelete.json()).toEqual({
      error: 'forbidden',
      code: 'forbidden',
    });
    expect(state.repo.remove).not.toHaveBeenCalled();

    state.isStaff.mockReturnValue(false);
    state.isWsAdmin.mockResolvedValue({ data: true, error: null });
    expect((await DELETE(makeReq('DELETE'), routeCtx)).status).toBe(200);
    expect(state.repo.remove).toHaveBeenCalledWith(LINK_ID, MEETING_ID);
  });

  it('rejects a staff link owner without meeting management before parsing PATCH', async () => {
    state.meetingRow = {
      id: MEETING_ID,
      creator_id: OTHER_USER_ID,
      time: null,
    };
    const response = await PATCH(makeReq('PATCH', '{bad'), routeCtx);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'forbidden',
      code: 'forbidden',
    });
    expect(state.repo?.list).not.toHaveBeenCalled();
    expect(state.repo?.update).not.toHaveBeenCalled();
  });

  it('rejects malformed linkId, malformed JSON, oversized body, and unexpected fields', async () => {
    const badPatchId = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'new-slug' })),
      {
        params: Promise.resolve({
          wsId: 'personal',
          meetingId: MEETING_ID,
          linkId: 'not-a-uuid',
        }),
      }
    );
    expect(badPatchId.status).toBe(400);
    expect(await badPatchId.json()).toEqual({ error: 'invalid_request' });

    const badDeleteId = await DELETE(makeReq('DELETE'), {
      params: Promise.resolve({
        wsId: 'personal',
        meetingId: MEETING_ID,
        linkId: 'not-a-uuid',
      }),
    });
    expect(badDeleteId.status).toBe(400);
    expect(await badDeleteId.json()).toEqual({ error: 'invalid_request' });

    const badJson = await PATCH(makeReq('PATCH', '{bad'), routeCtx);
    expect(badJson.status).toBe(400);

    const oversized = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'a'.repeat(5000) })),
      routeCtx
    );
    expect(oversized.status).toBe(413);

    const extraField = await PATCH(
      makeReq(
        'PATCH',
        JSON.stringify({ slug: 'valid-slug', creatorId: OTHER_USER_ID })
      ),
      routeCtx
    );
    expect(extraField.status).toBe(400);
    expect(await extraField.json()).toEqual({ error: 'invalid_request' });

    expect(state.repo?.update).not.toHaveBeenCalled();
    expect(state.repo?.remove).not.toHaveBeenCalled();
  });

  it('prevents cross-meeting/cross-workspace mutations and masks repository failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Link ID belonging to another meeting is not found in this meeting's list
    const foreignDelete = await DELETE(makeReq('DELETE'), {
      params: Promise.resolve({
        wsId: 'personal',
        meetingId: MEETING_ID,
        linkId: FOREIGN_LINK_ID,
      }),
    });
    expect(foreignDelete.status).toBe(404);
    expect(await foreignDelete.json()).toEqual({
      error: 'not_found',
      code: 'not_found',
    });

    // Cross-workspace meeting is not found
    state.meetingRow = null;
    const crossWs = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'renamed-slug' })),
      {
        params: Promise.resolve({
          wsId: OTHER_WS_ID,
          meetingId: MEETING_ID,
          linkId: LINK_ID,
        }),
      }
    );
    expect(crossWs.status).toBe(404);
    expect(await crossWs.json()).toEqual({ error: 'not_found' });

    // Unexpected repository error is masked without leaking details
    state.meetingRow = { id: MEETING_ID, creator_id: ACTOR_ID, time: null };
    vi.mocked(state.repo!.remove).mockRejectedValueOnce(
      new Error('raw supabase secret connection error')
    );
    const repoErr = await DELETE(makeReq('DELETE'), routeCtx);
    expect(repoErr.status).toBe(503);
    const repoErrBody = await repoErr.json();
    expect(repoErrBody).toEqual({ error: 'unavailable' });
    expect(JSON.stringify(repoErrBody)).not.toContain('supabase');
  });

  it('renames and deletes a vanity link with exact shapes and no-store headers', async () => {
    const patchRes = await PATCH(
      makeReq('PATCH', JSON.stringify({ slug: 'new-team', prefixed: true })),
      routeCtx
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await patchRes.json()).toEqual({
      link: {
        id: LINK_ID,
        slug: 'meet/new-team',
        url: 'https://ttr.gg/meet/new-team',
        kind: 'vanity',
        prefixed: true,
        expiresAt: expect.any(String),
        clicks: 5,
        canEdit: true,
        canDelete: true,
      },
    });
    expect(state.repo?.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        wsId: WS_ID,
        meetingId: MEETING_ID,
        actorId: ACTOR_ID,
        action: 'update',
        slug: 'meet/new-team',
        previousSlug: 'old-slug',
      })
    );

    const deleteRes = await DELETE(makeReq('DELETE'), routeCtx);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await deleteRes.json()).toEqual({ ok: true });
    expect(state.repo?.remove).toHaveBeenCalledWith(LINK_ID, MEETING_ID);
  });
});
