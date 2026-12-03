import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../app/api/v1/workspaces/[wsId]/meetings/[meetingId]/short-links/route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  createAdminClient: vi.fn(),
  membership: vi.fn(),
  verifiedUser: vi.fn(),
  hostTier: vi.fn(),
  permission: vi.fn(),
  ensureGenerated: vi.fn(),
  createVanity: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: mocks.verifiedUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  isVerifiedMeetCreator: async () => false,
  getHostMeetingTier: mocks.hostTier,
}));
vi.mock('@tuturuuu/utils/meet-short-link-policy', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/meet-short-link-policy')
  >()),
  meetShortLinksEnabled: () => true,
}));
vi.mock('./service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./service')>()),
  ensureGeneratedMeetShortLink: mocks.ensureGenerated,
  createVanityMeetShortLink: mocks.createVanity,
}));

const wsId = '00000000-0000-4000-8000-000000000001';
const meetingId = '00000000-0000-4000-8000-000000000002';
const params = Promise.resolve({ wsId, meetingId });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: 'user' },
    supabase: {},
  });
});

function post(body: { kind: 'generated' } | { kind: 'vanity'; slug: string }) {
  return POST(
    new NextRequest(
      `https://tuturuuu.com/api/v1/workspaces/${wsId}/meetings/${meetingId}/short-links`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
    { params }
  );
}

describe('meeting short-link creation access', () => {
  it.each([
    ['host', 'user', false, 200],
    ['co-host', 'host', true, 200],
    ['workspace member', 'host', false, 403],
  ])(
    'enforces meeting role for a %s',
    async (_label, creatorId, admin, status) => {
      mocks.membership.mockResolvedValue({
        ok: true,
        membershipType: 'MEMBER',
      });
      mocks.verifiedUser.mockResolvedValue({ id: 'user' });
      mocks.hostTier.mockResolvedValue('PLUS');
      mocks.permission.mockResolvedValue({ data: admin, error: null });
      const meeting = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: meetingId, creator_id: creatorId, time: null },
          error: null,
        }),
      };
      mocks.createAdminClient.mockResolvedValue({
        from: vi.fn().mockReturnValue(meeting),
        rpc: mocks.permission,
      });

      expect((await post({ kind: 'generated' })).status).toBe(status);
      expect(mocks.ensureGenerated).toHaveBeenCalledTimes(
        status === 200 ? 1 : 0
      );
      if (status === 403) {
        expect((await post({ kind: 'vanity', slug: 'team-sync' })).status).toBe(
          403
        );
        expect(mocks.createVanity).not.toHaveBeenCalled();
      }
      expect(meeting.eq).toHaveBeenCalledWith('ws_id', wsId);
    }
  );

  it.each([
    ['workspace guest', 'membership_type_mismatch'],
    ['outside attendee', 'membership_missing'],
  ])(
    'denies a %s before accessing shortener storage',
    async (_label, error) => {
      mocks.membership.mockResolvedValue({ ok: false, error });
      expect((await post({ kind: 'generated' })).status).toBe(403);
      expect((await post({ kind: 'vanity', slug: 'team-sync' })).status).toBe(
        403
      );
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      expect(mocks.ensureGenerated).not.toHaveBeenCalled();
      expect(mocks.createVanity).not.toHaveBeenCalled();
    }
  );

  it('denies anonymous accounts before checking membership', async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: 'anon', is_anonymous: true },
      supabase: {},
    });
    expect((await post({ kind: 'generated' })).status).toBe(403);
    expect(mocks.membership).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});
