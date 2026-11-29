import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../app/api/v1/workspaces/[wsId]/meetings/[meetingId]/short-links/route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  createAdminClient: vi.fn(),
  membership: vi.fn(),
  ensureGenerated: vi.fn(),
  createVanity: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  getHostMeetingTier: vi.fn(),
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
