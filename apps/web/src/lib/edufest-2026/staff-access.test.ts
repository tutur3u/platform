import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: mocks.createClient,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));

const { resolveEdufestStaffAccess } = await import('./staff-access');

const staffUser = {
  id: 'staff-1',
  email: 'staff@tuturuuu.com',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: {},
  identities: [{ provider: 'email', identity_data: {} }],
};

describe('resolveEdufestStaffAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockResolvedValue({});
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  });

  it('denies any workspace other than the root without a session lookup', async () => {
    expect(await resolveEdufestStaffAccess('some-team')).toEqual({
      ok: false,
      reason: 'not_root',
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('denies a signed-out viewer', async () => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({ user: null });
    expect(await resolveEdufestStaffAccess('internal')).toEqual({
      ok: false,
      reason: 'signed_out',
    });
  });

  it('denies non-staff, unverified, look-alike, xwf and QA test accounts', async () => {
    for (const user of [
      { ...staffUser, email: 'someone@example.com' },
      { ...staffUser, email: 'staff@tuturuuu.com.evil.test' },
      { ...staffUser, email_confirmed_at: null },
      { ...staffUser, email: 'staff@xwf.tuturuuu.com' },
      { ...staffUser, app_metadata: { qa_test: true } },
      { ...staffUser, email: 'qa+abcd1234-1@tuturuuu.com' },
      { ...staffUser, identities: [] },
    ]) {
      mocks.resolveAuthenticatedSessionUser.mockResolvedValue({ user });
      expect(await resolveEdufestStaffAccess(ROOT_WORKSPACE_ID)).toEqual({
        ok: false,
        reason: 'not_staff',
      });
    }
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalled();
  });

  it('denies staff who are not root workspace members', async () => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: staffUser,
    });
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: false,
      error: 'membership_lookup_failed',
    });
    expect(await resolveEdufestStaffAccess('internal')).toEqual({
      ok: false,
      reason: 'not_member',
    });
  });

  it('allows verified staff in the root workspace', async () => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: staffUser,
    });
    expect(await resolveEdufestStaffAccess('internal')).toEqual({
      ok: true,
      userId: 'staff-1',
    });
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: ROOT_WORKSPACE_ID, userId: 'staff-1' })
    );
  });
});
