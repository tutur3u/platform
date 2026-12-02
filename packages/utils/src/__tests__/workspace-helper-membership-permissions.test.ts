import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateAdminClient, mockCreateClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockCreateClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async (...args: unknown[]) => {
    const client = await mockCreateAdminClient(...args);
    if (typeof client?.schema === 'function') return client;
    return {
      schema: () => ({ rpc: async () => ({ error: { code: 'PGRST202' } }) }),
      rpc: async () => ({ data: true, error: null }),
      ...client,
    };
  },
  createClient: mockCreateClient,
}));

import { getPermissions } from '../workspace-helper';

describe('getPermissions membership type gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves personal slug with an explicit app-session user', async () => {
    const personalWorkspaceId = '11111111-1111-4111-8111-111111111111';
    const adminAuthGetUser = vi.fn();

    const personalWorkspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    personalWorkspaceQuery.select.mockReturnValue(personalWorkspaceQuery);
    personalWorkspaceQuery.eq.mockReturnValue(personalWorkspaceQuery);
    personalWorkspaceQuery.maybeSingle.mockResolvedValue({
      data: { id: personalWorkspaceId },
      error: null,
    });

    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: { type: 'MEMBER' },
      error: null,
    });

    const roleMembersQuery = {
      select: vi.fn(),
      eq: vi.fn(),
    };
    roleMembersQuery.select.mockReturnValue(roleMembersQuery);
    roleMembersQuery.eq.mockImplementation((field) => {
      if (field === 'workspace_roles.workspace_role_permissions.enabled') {
        return Promise.resolve({ data: [], error: null });
      }
      return roleMembersQuery;
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'user-1' },
      error: null,
    });

    const defaultPermissionsQuery = {
      select: vi.fn(),
      eq: vi.fn(),
    };
    defaultPermissionsQuery.select.mockReturnValue(defaultPermissionsQuery);
    defaultPermissionsQuery.eq.mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({ data: [], error: null });
      }
      return defaultPermissionsQuery;
    });

    const workspacesFrom = vi
      .fn()
      .mockReturnValueOnce(personalWorkspaceQuery)
      .mockReturnValueOnce(workspaceQuery);

    mockCreateAdminClient.mockResolvedValue({
      auth: { getUser: adminAuthGetUser },
      from: vi.fn((table: string) => {
        if (table === 'workspaces') return workspacesFrom();
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspace_role_members') return roleMembersQuery;
        if (table === 'workspace_default_permissions') {
          return defaultPermissionsQuery;
        }
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      user: { id: 'user-1', email: 'user@example.com' },
      wsId: 'personal',
    });

    expect(permissions?.wsId).toBe(personalWorkspaceId);
    expect(permissions?.membershipType).toBe('MEMBER');
    expect(permissions?.containsPermission('manage_calendar')).toBe(true);
    expect(adminAuthGetUser).not.toHaveBeenCalled();
    expect(personalWorkspaceQuery.eq).toHaveBeenCalledWith('personal', true);
    expect(personalWorkspaceQuery.eq).toHaveBeenCalledWith(
      'creator_id',
      'user-1'
    );
    expect(membershipQuery.eq).toHaveBeenCalledWith(
      'ws_id',
      personalWorkspaceId
    );
    expect(workspaceQuery.eq).toHaveBeenCalledWith('id', personalWorkspaceId);
    expect(roleMembersQuery.select).not.toHaveBeenCalled();
    expect(defaultPermissionsQuery.select).not.toHaveBeenCalled();
  });

  it('grants full member permissions to a creator with a missing membership row', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'user-1' },
      error: null,
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspaces') return workspaceQuery;
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      user: { id: 'user-1', email: 'creator@example.com' },
      wsId: workspaceId,
    });

    expect(permissions?.membershipType).toBe('MEMBER');
    expect(permissions?.containsPermission('manage_workspace_settings')).toBe(
      true
    );
    expect(permissions?.containsPermission('manage_workspace_members')).toBe(
      true
    );
  });

  it('normalizes a creator GUEST membership to effective MEMBER permissions', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: { type: 'GUEST' },
      error: null,
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'user-1' },
      error: null,
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspaces') return workspaceQuery;
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      user: { id: 'user-1', email: 'creator@example.com' },
      wsId: workspaceId,
    });

    expect(permissions?.membershipType).toBe('MEMBER');
    expect(permissions?.containsPermission('manage_workspace_roles')).toBe(
      true
    );
  });

  it('denies an unrelated user when the membership row is missing', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'owner-1' },
      error: null,
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspaces') return workspaceQuery;
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      user: { id: 'user-1', email: 'unrelated@example.com' },
      wsId: workspaceId,
    });

    expect(permissions).toBeNull();
  });

  it('returns a read-only permission context for a guest without defaults', async () => {
    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };

    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: { type: 'GUEST' },
      error: null,
    });

    const workspacesQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };

    workspacesQuery.select.mockReturnValue(workspacesQuery);
    workspacesQuery.eq.mockReturnValue(workspacesQuery);
    workspacesQuery.maybeSingle.mockResolvedValue({
      data: { id: '11111111-1111-4111-8111-111111111111' },
      error: null,
    });

    mockCreateClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1', email: 'user@example.com' } },
        }),
      },
      from: vi.fn((table: string) => {
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspaces') return workspacesQuery;
        throw new Error(`Unexpected table lookup: ${table}`);
      }),
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'owner-1' },
      error: null,
    });

    const defaultPermissionsQuery = {
      select: vi.fn(),
      eq: vi.fn(),
    };
    defaultPermissionsQuery.select.mockReturnValue(defaultPermissionsQuery);
    defaultPermissionsQuery.eq.mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({ data: [], error: null });
      }
      return defaultPermissionsQuery;
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'workspaces') return workspaceQuery;
        if (table === 'workspace_default_permissions') {
          return defaultPermissionsQuery;
        }
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      wsId: '11111111-1111-4111-8111-111111111111',
    });

    expect(permissions).toMatchObject({
      membershipType: 'GUEST',
      permissions: [],
      wsId: '11111111-1111-4111-8111-111111111111',
    });
    expect(permissions?.containsPermission('manage_workspace_settings')).toBe(
      false
    );
    expect(defaultPermissionsQuery.eq).toHaveBeenCalledWith(
      'member_type',
      'GUEST'
    );
  });

  it('uses guest default permissions for GUEST callers', async () => {
    const membershipQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };

    membershipQuery.select.mockReturnValue(membershipQuery);
    membershipQuery.eq.mockReturnValue(membershipQuery);
    membershipQuery.maybeSingle.mockResolvedValue({
      data: { type: 'GUEST' },
      error: null,
    });

    mockCreateClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1', email: 'user@example.com' } },
        }),
      },
      from: vi.fn((table: string) => {
        if (table === 'workspace_members') return membershipQuery;
        throw new Error(`Unexpected table lookup: ${table}`);
      }),
    });

    const workspaceQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn(),
    };
    workspaceQuery.select.mockReturnValue(workspaceQuery);
    workspaceQuery.eq.mockReturnValue(workspaceQuery);
    workspaceQuery.single.mockResolvedValue({
      data: { creator_id: 'owner-1' },
      error: null,
    });

    const defaultPermissionsQuery = {
      select: vi.fn(),
      eq: vi.fn(),
    };
    defaultPermissionsQuery.select.mockReturnValue(defaultPermissionsQuery);
    defaultPermissionsQuery.eq.mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({
          data: [{ permission: 'manage_workspace_roles' }],
          error: null,
        });
      }
      return defaultPermissionsQuery;
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'workspaces') return workspaceQuery;
        if (table === 'workspace_default_permissions') {
          return defaultPermissionsQuery;
        }
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      wsId: '11111111-1111-4111-8111-111111111111',
    });

    expect(permissions?.membershipType).toBe('GUEST');
    expect(permissions?.permissions).toEqual(['manage_workspace_roles']);
    expect(permissions?.containsPermission('manage_workspace_roles')).toBe(
      true
    );
    expect(permissions?.containsPermission('manage_workspace_members')).toBe(
      false
    );
    expect(defaultPermissionsQuery.eq).toHaveBeenCalledWith(
      'member_type',
      'GUEST'
    );
  });
});
