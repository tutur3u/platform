import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createExternalProjectWorkspaceAccessAdapter,
  createStandardWorkspaceAccessAdapter,
  mergeWorkspaceInvitationRoles,
} from './adapters';

const mocks = vi.hoisted(() => ({
  addRoleMembers: vi.fn(),
  createWorkspaceRole: vi.fn(),
  inviteWorkspaceMember: vi.fn().mockResolvedValue({ message: 'success' }),
  updateWorkspaceDefaultPermissions: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/roles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api/roles')>()),
  addRoleMembers: mocks.addRoleMembers,
}));

vi.mock('@tuturuuu/internal-api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api/settings')>()),
  createWorkspaceRole: mocks.createWorkspaceRole,
  updateWorkspaceDefaultPermissions: mocks.updateWorkspaceDefaultPermissions,
}));

vi.mock('@tuturuuu/internal-api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/internal-api/workspaces')
  >()),
  inviteWorkspaceMember: mocks.inviteWorkspaceMember,
}));

describe('workspace access adapters', () => {
  it('offers board-guest removal only where removal revokes board shares', () => {
    expect(
      createStandardWorkspaceAccessAdapter().removesDirectBoardGuests
    ).toBe(true);
    expect(
      createExternalProjectWorkspaceAccessAdapter().removesDirectBoardGuests
    ).toBeUndefined();
  });

  it('hydrates pending email and registered-user invitations with their assigned roles', () => {
    const members = mergeWorkspaceInvitationRoles(
      [
        {
          default_permissions: [],
          email: 'pending@example.com',
          id: null,
          is_creator: false,
          pending: true,
          roles: [],
        },
        {
          default_permissions: [],
          email: null,
          id: 'user-2',
          is_creator: false,
          pending: true,
          roles: [],
        },
        {
          default_permissions: [],
          email: 'joined@example.com',
          id: 'user-3',
          is_creator: false,
          pending: false,
          roles: [{ id: 'role-owner', name: 'Owner', permissions: [] }],
        },
      ],
      [
        {
          email: 'Pending@Example.com',
          roles: [
            { id: 'role-editor', name: 'Editor' },
            { id: 'role-reviewer', name: 'Reviewer' },
          ],
          userId: null,
        },
        {
          email: null,
          roles: [{ id: 'role-reviewer', name: 'Reviewer' }],
          userId: 'user-2',
        },
      ]
    );

    expect(members[0]?.roles).toEqual([
      { id: 'role-editor', name: 'Editor', permissions: [] },
      { id: 'role-reviewer', name: 'Reviewer', permissions: [] },
    ]);
    expect(members[1]?.roles).toEqual([
      { id: 'role-reviewer', name: 'Reviewer', permissions: [] },
    ]);
    expect(members[2]?.roles).toEqual([
      { id: 'role-owner', name: 'Owner', permissions: [] },
    ]);
  });

  it('forwards multiple role assignments with every standard invite', async () => {
    const adapter = createStandardWorkspaceAccessAdapter();

    await adapter.inviteMembers('ws-1', {
      accessPreset: 'member',
      emails: ['editor@example.com'],
      memberType: 'MEMBER',
      roleIds: ['role-editor', 'role-reviewer'],
    });

    expect(mocks.inviteWorkspaceMember).toHaveBeenCalledWith('ws-1', {
      accessPreset: 'member',
      confirmDefaultAdminMigration: undefined,
      email: 'editor@example.com',
      memberType: 'MEMBER',
      roleIds: ['role-editor', 'role-reviewer'],
    });
  });

  it('says when the workspace filled up before every invitation was sent', async () => {
    mocks.inviteWorkspaceMember
      .mockResolvedValueOnce({ message: 'success' })
      .mockRejectedValueOnce(
        Object.assign(new Error('full'), {
          errorCode: 'FREE_MEMBER_LIMIT_REACHED',
        })
      );

    await expect(
      createStandardWorkspaceAccessAdapter().inviteMembers('ws-1', {
        emails: ['one@example.com', 'two@example.com'],
        memberType: 'MEMBER',
      })
    ).resolves.toMatchObject({ successCount: 1, workspaceFull: true });
  });

  describe('removing default admin', () => {
    const memberIds = Array.from({ length: 250 }, (_, i) => `member-${i}`);
    const payload = {
      memberIds,
      permissions: [{ enabled: true, id: 'admin' }],
      roleName: 'Admin',
    };

    beforeEach(() => {
      vi.clearAllMocks();
      mocks.addRoleMembers.mockResolvedValue({ message: 'success' });
      mocks.createWorkspaceRole.mockResolvedValue({ id: 'role-admin' });
    });

    it('adds 250 members in batches of at most 100, then removes the default', async () => {
      await createStandardWorkspaceAccessAdapter().hardenDefaultAdmin?.(
        'ws-1',
        payload
      );

      const batches = mocks.addRoleMembers.mock.calls.map((call) => call[2]);
      expect(batches.map((batch) => batch.length)).toEqual([100, 100, 50]);
      expect(batches.flat()).toEqual(memberIds);
      expect(
        mocks.updateWorkspaceDefaultPermissions
      ).toHaveBeenCalledExactlyOnceWith('ws-1', 'MEMBER', {
        permissions: [{ enabled: false, id: 'admin' }],
      });
      expect(
        mocks.updateWorkspaceDefaultPermissions.mock.invocationCallOrder[0]
      ).toBeGreaterThan(
        mocks.addRoleMembers.mock.invocationCallOrder[2] as number
      );
    });

    it('sends one more request for the 101st member', async () => {
      await createStandardWorkspaceAccessAdapter().hardenDefaultAdmin?.(
        'ws-1',
        { ...payload, memberIds: memberIds.slice(0, 101) }
      );

      expect(
        mocks.addRoleMembers.mock.calls.map((call) => call[2].length)
      ).toEqual([100, 1]);
    });

    it('keeps the default when a later batch fails and says how far it got', async () => {
      mocks.addRoleMembers
        .mockResolvedValueOnce({ message: 'success' })
        .mockRejectedValueOnce(new Error('Server error'));

      await expect(
        createStandardWorkspaceAccessAdapter().hardenDefaultAdmin?.(
          'ws-1',
          payload
        )
      ).rejects.toMatchObject({
        addedCount: 100,
        message: 'Server error',
        name: 'RoleMembersIncompleteError',
        totalCount: 250,
      });
      expect(mocks.addRoleMembers).toHaveBeenCalledTimes(2);
      expect(mocks.updateWorkspaceDefaultPermissions).not.toHaveBeenCalled();
    });
  });
});
