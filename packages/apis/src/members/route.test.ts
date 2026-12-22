import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: vi.fn(),
}));

import { revokeWorkspaceMemberAccessRecords } from './route';

describe('revokeWorkspaceMemberAccessRecords', () => {
  it('revokes a pending email invitation case-insensitively with the authorized admin client', async () => {
    const lookupIlike = vi.fn().mockResolvedValue({
      data: [{ id: 'invited-user-1' }],
      error: null,
    });
    const pendingEq = vi.fn(() => ({ ilike: lookupIlike }));
    const inviteIn = vi.fn().mockResolvedValue({ error: null });
    const emailIlike = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn((table: string) => {
      if (table === 'workspace_members_and_invites') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ eq: pendingEq })),
          })),
        };
      }
      if (table === 'workspace_invites') {
        return {
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({ in: inviteIn })),
          })),
        };
      }
      if (table === 'workspace_email_invites') {
        return {
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({ ilike: emailIlike })),
          })),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await revokeWorkspaceMemberAccessRecords({
      sbAdmin: { from } as never,
      userEmail: 'invite@example.com',
      userId: null,
      wsId: 'workspace-1',
    });

    expect(lookupIlike).toHaveBeenCalledWith('email', 'invite@example.com');
    expect(pendingEq).toHaveBeenCalledWith('pending', true);
    expect(inviteIn).toHaveBeenCalledWith('user_id', ['invited-user-1']);
    expect(emailIlike).toHaveBeenCalledWith('email', 'invite@example.com');
  });

  it('revokes direct invitations by user id', async () => {
    const inviteUserEq = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({
      delete: vi.fn(() => ({
        eq: vi.fn(() => ({ eq: inviteUserEq })),
      })),
    }));

    await revokeWorkspaceMemberAccessRecords({
      sbAdmin: { from } as never,
      userEmail: null,
      userId: 'user-1',
      wsId: 'workspace-1',
    });

    expect(inviteUserEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(from).toHaveBeenCalledExactlyOnceWith('workspace_invites');
  });
});
