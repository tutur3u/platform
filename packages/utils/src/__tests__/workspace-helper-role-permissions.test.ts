import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateAdminClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async (...args: unknown[]) => ({
    schema: () => ({ rpc: async () => ({ error: { code: 'PGRST202' } }) }),
    rpc: async () => ({ data: true, error: null }),
    ...(await mockCreateAdminClient(...args)),
  }),
  createClient: vi.fn(),
}));

import { getPermissions } from '../workspace-helper';

describe('getPermissions role permission scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cancels the service-role permission read through the scoped transport', async () => {
    const controller = new AbortController();
    const observed = vi.fn();
    const readFetch = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          controller.signal.addEventListener(
            'abort',
            () => {
              observed();
              resolve(Response.json({}, { status: 503 }));
            },
            { once: true }
          );
        })
    );
    mockCreateAdminClient.mockImplementationOnce(async (options) => ({
      from: (table: string) => ({
        select: () => ({
          eq: () =>
            table === 'workspace_members'
              ? {
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: { type: 'MEMBER' },
                      error: null,
                    }),
                  }),
                }
              : {
                  single: async () => {
                    const response = await options.fetch?.(
                      'https://database.invalid/workspace'
                    );
                    return { data: null, error: { status: response?.status } };
                  },
                },
        }),
      }),
    }));

    const pending = getPermissions({
      user: { id: 'user-1' },
      wsId: '11111111-1111-4111-8111-111111111111',
      adminFetch: readFetch,
    });
    await vi.waitFor(() => expect(readFetch).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect(observed).toHaveBeenCalledOnce();
  });

  it('only reads role permission rows scoped to the resolved workspace', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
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

    const roleMembersQuery = {
      select: vi.fn(),
      eq: vi.fn(),
    };
    roleMembersQuery.select.mockReturnValue(roleMembersQuery);
    roleMembersQuery.eq.mockImplementation((field) => {
      if (field === 'workspace_roles.workspace_role_permissions.enabled') {
        return Promise.resolve({
          data: [
            {
              workspace_roles: {
                workspace_role_permissions: [{ permission: 'manage_users' }],
              },
            },
          ],
          error: null,
        });
      }
      return roleMembersQuery;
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
        if (table === 'workspace_members') return membershipQuery;
        if (table === 'workspaces') return workspaceQuery;
        if (table === 'workspace_role_members') return roleMembersQuery;
        if (table === 'workspace_default_permissions') {
          return defaultPermissionsQuery;
        }
        throw new Error(`Unexpected admin table lookup: ${table}`);
      }),
    });

    const permissions = await getPermissions({
      user: { id: 'user-1', email: 'member@example.com' },
      wsId: workspaceId,
    });

    expect(permissions?.containsPermission('manage_users')).toBe(true);
    expect(roleMembersQuery.eq).toHaveBeenCalledWith(
      'workspace_roles.ws_id',
      workspaceId
    );
    expect(roleMembersQuery.eq).toHaveBeenCalledWith(
      'workspace_roles.workspace_role_permissions.ws_id',
      workspaceId
    );
  });
});

describe('getPermissions for temporary QA admins', () => {
  const wsId = '11111111-1111-4111-8111-111111111111';
  const user = { id: 'user-1', email: 'qa+abcd1234-2@tuturuuu.com' };

  function callPermissions(
    rolePermissions: string[],
    options?: { legacy?: boolean; legacyAdmin?: boolean; error?: string }
  ) {
    const effective = vi.fn(async () =>
      options?.error || options?.legacy
        ? { error: { code: options.error ?? 'PGRST202' } }
        : { data: rolePermissions, error: null }
    );
    const publicRpc = vi.fn(
      async (_name: string, { p_permission }: { p_permission: string }) => ({
        data: options?.legacyAdmin === true && p_permission === 'admin',
        error: null,
      })
    );
    const legacyRows = {
      data: [
        {
          workspace_roles: {
            workspace_role_permissions: [{ permission: 'admin' }],
          },
        },
      ],
      error: null,
    };
    const from = vi.fn((name: string) => {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((field: string) => {
          if (field === 'workspace_roles.workspace_role_permissions.enabled')
            return Promise.resolve(legacyRows);
          if (field === 'enabled')
            return Promise.resolve({
              data: [{ permission: 'manage_users' }],
              error: null,
            });
          return query;
        }),
        single: async () => ({ data: { creator_id: 'owner-1' }, error: null }),
        maybeSingle: async () => ({ data: { type: 'MEMBER' }, error: null }),
      };
      if (
        ![
          'workspaces',
          'workspace_members',
          'workspace_default_permissions',
          'workspace_role_members',
        ].includes(name)
      ) {
        throw new Error(`Unexpected lookup ${name}`);
      }
      return query;
    });
    mockCreateAdminClient.mockResolvedValue({
      schema: () => ({ rpc: effective }),
      rpc: publicRpc,
      from,
    });
    return {
      result: getPermissions({ wsId, user }),
      effective,
      publicRpc,
      from,
    };
  }

  it('recognizes an active QA grant from the filtered role RPC', async () => {
    const { result, effective, from } = callPermissions(['admin']);
    const permissions = await result;
    expect(permissions?.isWorkspaceAdmin).toBe(true);
    expect(permissions?.containsPermission('manage_workspace_settings')).toBe(
      true
    );
    expect(effective).toHaveBeenCalledWith(
      'workspace_active_role_permissions',
      { p_user_id: user.id, p_ws_id: wsId }
    );
    expect(from).not.toHaveBeenCalledWith('workspace_role_members');
  });

  it.each(['expired', 'revoked'])(
    'ignores a %s QA grant while role rows still exist',
    async () => {
      const { result, from } = callPermissions([]);
      const permissions = await result;
      expect(permissions?.isWorkspaceAdmin).toBe(false);
      expect(permissions?.containsPermission('manage_workspace_settings')).toBe(
        false
      );
      expect(permissions?.containsPermission('manage_users')).toBe(true);
      expect(from).not.toHaveBeenCalledWith('workspace_role_members');
    }
  );

  it('checks the authoritative admin flag when the role RPC is absent', async () => {
    const { result, publicRpc, from } = callPermissions([], { legacy: true });
    expect((await result)?.isWorkspaceAdmin).toBe(false);
    expect(from).toHaveBeenCalledWith('workspace_role_members');
    expect(publicRpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: wsId,
      p_user_id: user.id,
      p_permission: 'admin',
    });
  });

  it('keeps verified admin access and checks role management separately during the fallback', async () => {
    const { result, publicRpc } = callPermissions([], {
      legacy: true,
      legacyAdmin: true,
    });
    const permissions = await result;
    expect(permissions?.isWorkspaceAdmin).toBe(true);
    expect(permissions?.containsPermission('manage_workspace_settings')).toBe(
      true
    );
    expect(permissions?.containsPermission('manage_workspace_roles')).toBe(
      false
    );
    expect(publicRpc).toHaveBeenNthCalledWith(2, 'has_workspace_permission', {
      p_ws_id: wsId,
      p_user_id: user.id,
      p_permission: 'manage_workspace_roles',
    });
  });

  it('does not read unfiltered roles after any other role RPC error', async () => {
    const { result, from } = callPermissions([], { error: '42501' });
    await expect(result).resolves.toBeNull();
    expect(from).not.toHaveBeenCalledWith('workspace_role_members');
  });
});
