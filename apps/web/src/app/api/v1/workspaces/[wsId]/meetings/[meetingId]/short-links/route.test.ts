import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MeetShortLinkRepository,
  MeetShortLinkRow,
} from '@/lib/meet-short-links/service';

const state = vi.hoisted(() => ({
  adminClient: vi.fn(),
  auth: vi.fn(),
  connection: vi.fn(),
  eqCalls: [] as Array<[string, string]>,
  hostTier: vi.fn(),
  isStaff: vi.fn(),
  isWsAdmin: vi.fn(),
  meetingRow: {
    id: '33333333-3333-4333-8333-333333333333',
    creator_id: '22222222-2222-4222-8222-222222222222',
    time: null as string | null,
  } as { id: string; creator_id: string; time: string | null } | null,
  meetingError: null as unknown,
  member: vi.fn(),
  normalizeWsId: vi.fn(),
  repo: null as MeetShortLinkRepository | null,
  verifiedAuthUser: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: state.connection,
}));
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

import { GET, POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const MEETING_ID = '33333333-3333-4333-8333-333333333333';
const LINK_ID = '44444444-4444-4444-8444-444444444444';

function createFakeRepo(
  seed: MeetShortLinkRow[] = []
): MeetShortLinkRepository {
  const rows = [...seed];
  return {
    list: vi.fn(async () => rows.map((r) => ({ ...r }))),
    purgeExpired: vi.fn(async () => {}),
    clicks: vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, 3]))
    ),
    insert: vi.fn(async (row) => {
      const created: MeetShortLinkRow = {
        id: LINK_ID,
        slug: row.slug,
        kind: row.kind,
        creatorId: row.creatorId,
        expiresAt: row.expiresAt,
      };
      rows.push(created);
      return created;
    }),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    recentActions: vi.fn(async () => 0),
    audit: vi.fn(async () => {}),
  };
}

function makeReq(method: 'GET' | 'POST', body?: string) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/workspaces/personal/meetings/${MEETING_ID}/short-links`,
    { method, body }
  );
}

const routeCtx = {
  params: Promise.resolve({ wsId: 'personal', meetingId: MEETING_ID }),
};

describe('Workspace meeting short-links collection route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_SHORT_LINKS_ENABLED', 'true');
    state.eqCalls = [];
    state.meetingRow = { id: MEETING_ID, creator_id: ACTOR_ID, time: null };
    state.meetingError = null;
    state.repo = createFakeRepo();
    state.auth.mockResolvedValue({
      ok: true,
      supabase: { tag: 'user-client' },
      user: { id: ACTOR_ID },
    });
    state.normalizeWsId.mockResolvedValue(WS_ID);
    state.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    state.verifiedAuthUser.mockResolvedValue({ id: ACTOR_ID });
    state.isStaff.mockReturnValue(false);
    state.hostTier.mockResolvedValue('PRO');
    state.isWsAdmin.mockResolvedValue({ data: false, error: null });
    state.adminClient.mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: (col1: string, val1: string) => {
            state.eqCalls.push([col1, val1]);
            return {
              eq: (col2: string, val2: string) => {
                state.eqCalls.push([col2, val2]);
                return {
                  maybeSingle: async () => ({
                    data: state.meetingRow,
                    error: state.meetingError,
                  }),
                };
              },
            };
          },
        }),
      }),
      rpc: state.isWsAdmin,
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enforces 401 signed-out, 422 invalid workspace, and 403 non-member without admin access', async () => {
    state.auth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect((await GET(makeReq('GET'), routeCtx)).status).toBe(401);

    state.normalizeWsId.mockRejectedValueOnce(new Error('secret db handle'));
    const badWs = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: 'invalid', meetingId: MEETING_ID }),
    });
    expect(badWs.status).toBe(422);
    const badWsBody = await badWs.json();
    expect(badWsBody).toEqual({ error: 'invalid_workspace' });
    expect(JSON.stringify(badWsBody)).not.toContain('secret db');

    state.member.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    const nonMember = await POST(
      makeReq('POST', JSON.stringify({ kind: 'generated' })),
      routeCtx
    );
    expect(nonMember.status).toBe(403);
    expect(await nonMember.json()).toEqual({
      error: 'Workspace access denied',
    });

    expect(state.adminClient).not.toHaveBeenCalled();
  });

  it('enforces staff-only vanity creation, eligibility checks, and cross-workspace 404 scoping', async () => {
    // Non-staff member cannot create a vanity link or unprefixed generated link
    const vanityDenied = await POST(
      makeReq('POST', JSON.stringify({ kind: 'vanity', slug: 'team-sync' })),
      routeCtx
    );
    expect(vanityDenied.status).toBe(403);
    expect(await vanityDenied.json()).toEqual({
      error: 'staff_only',
      code: 'staff_only',
    });

    const unprefixedDenied = await POST(
      makeReq('POST', JSON.stringify({ kind: 'generated', prefixed: false })),
      routeCtx
    );
    expect(unprefixedDenied.status).toBe(403);
    expect(await unprefixedDenied.json()).toEqual({
      error: 'staff_only',
      code: 'staff_only',
    });

    // Free-tier host is not eligible
    state.hostTier.mockResolvedValueOnce('FREE');
    const freeDenied = await POST(
      makeReq('POST', JSON.stringify({ kind: 'generated' })),
      routeCtx
    );
    expect(freeDenied.status).toBe(403);
    expect(await freeDenied.json()).toEqual({
      error: 'not_eligible',
      code: 'not_eligible',
    });

    // Cross-workspace meeting lookup returns 404
    state.meetingRow = null;
    const crossWs = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: OTHER_WS_ID, meetingId: MEETING_ID }),
    });
    expect(crossWs.status).toBe(404);
    expect(await crossWs.json()).toEqual({ error: 'not_found' });
  });

  it('rejects malformed meetingId, malformed JSON, oversized body, reserved slug, and unexpected fields', async () => {
    const badMeetingId = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: 'personal', meetingId: 'not-a-uuid' }),
    });
    expect(badMeetingId.status).toBe(400);
    expect(await badMeetingId.json()).toEqual({ error: 'invalid_request' });
    expect(state.adminClient).not.toHaveBeenCalled();

    const badJson = await POST(makeReq('POST', '{bad'), routeCtx);
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ error: 'invalid_request' });

    const oversized = await POST(
      makeReq(
        'POST',
        JSON.stringify({ kind: 'vanity', slug: 'a'.repeat(5000) })
      ),
      routeCtx
    );
    expect(oversized.status).toBe(413);

    const extraField = await POST(
      makeReq(
        'POST',
        JSON.stringify({ kind: 'generated', staff: true, wsId: OTHER_WS_ID })
      ),
      routeCtx
    );
    expect(extraField.status).toBe(400);
    expect(await extraField.json()).toEqual({ error: 'invalid_request' });

    state.isStaff.mockReturnValue(true);
    const reserved = await POST(
      makeReq('POST', JSON.stringify({ kind: 'vanity', slug: 'admin' })),
      routeCtx
    );
    expect(reserved.status).toBe(400);
    expect(await reserved.json()).toEqual({
      error: 'reserved_slug',
      code: 'reserved_slug',
    });
  });

  it('hides backend errors and returns exact GET/POST shapes scoped to normalized workspace', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    state.meetingError = { message: 'secret postgres error' };
    const dbErr = await GET(makeReq('GET'), routeCtx);
    expect(dbErr.status).toBe(503);
    const dbErrBody = await dbErr.json();
    expect(dbErrBody).toEqual({ error: 'unavailable' });
    expect(JSON.stringify(dbErrBody)).not.toContain('postgres');

    state.meetingError = null;
    state.eqCalls = [];
    state.normalizeWsId.mockResolvedValue(OTHER_WS_ID);

    const postRes = await POST(
      makeReq('POST', JSON.stringify({ kind: 'generated' })),
      { params: Promise.resolve({ wsId: OTHER_WS_ID, meetingId: MEETING_ID }) }
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get('cache-control')).toBe('private, no-store');
    const postBody = (await postRes.json()) as {
      link: {
        id: string;
        slug: string;
        url: string;
        kind: string;
        prefixed: boolean;
        expiresAt: string;
        clicks: number;
        canEdit: boolean;
        canDelete: boolean;
      };
    };
    expect(postBody.link).toEqual({
      id: LINK_ID,
      slug: expect.stringMatching(/^meet\/[A-Za-z0-9]{7}$/),
      url: expect.stringMatching(/^https:\/\/ttr\.gg\/meet\/[A-Za-z0-9]{7}$/),
      kind: 'generated',
      prefixed: true,
      expiresAt: expect.any(String),
      clicks: 0,
      canEdit: false,
      canDelete: true,
    });
    expect(state.eqCalls).toEqual([
      ['id', MEETING_ID],
      ['ws_id', OTHER_WS_ID],
    ]);

    state.connection.mockClear();
    const getRes = await GET(makeReq('GET'), {
      params: Promise.resolve({ wsId: OTHER_WS_ID, meetingId: MEETING_ID }),
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe('private, no-store');
    expect(state.connection).toHaveBeenCalledTimes(1);
    expect(await getRes.json()).toEqual({
      eligible: true,
      canCreate: true,
      staff: false,
      canonicalUrl: `https://tuturuuu.com/meet/${OTHER_WS_ID}/meetings/${MEETING_ID}`,
      links: [{ ...postBody.link, clicks: 3 }],
    });
  });
});
