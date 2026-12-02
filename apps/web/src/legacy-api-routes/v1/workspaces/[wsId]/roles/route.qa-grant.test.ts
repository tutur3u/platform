import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PUT as updateDefaults } from './default/route';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  resolveSessionAuthContext: vi.fn(),
  databasePermission: vi.fn(),
  createRole: vi.fn(),
  writePermissions: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveSessionAuthContext,
}));

const wsId = 'a3af2bc5-fe1e-44da-bbb0-235675077eaf';
const actor = {
  id: '6c8ab8c0-dcdf-4e7a-80f3-95ae8ad3f063',
  email: 'qa+testgrnt-2@tuturuuu.com',
};

function selectQuery(result: unknown) {
  const lookup = {
    select: () => lookup,
    eq: () => lookup,
    single: async () => ({ data: result, error: null }),
    maybeSingle: async () => ({ data: result, error: null }),
  };
  return lookup;
}

function createRole() {
  return POST(
    new Request('http://localhost/roles', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Role management test',
        permissions: [{ enabled: true, id: 'manage_workspace_roles' }],
      }),
    }),
    { params: Promise.resolve({ wsId }) }
  );
}

describe('role creation authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      user: actor,
    });
    mocks.createAdminClient
      .mockResolvedValueOnce({
        from: (table: string) => {
          if (table === 'workspace_members')
            return selectQuery({ type: 'MEMBER' });
          if (table === 'workspaces')
            return selectQuery({ creator_id: 'owner' });
          if (table === 'workspace_default_permissions') {
            const defaults = {
              select: () => defaults,
              eq: (column: string) =>
                column === 'enabled' ? { data: [], error: null } : defaults,
            };
            return defaults;
          }
          throw new Error(`Unexpected permission lookup ${table}`);
        },
        schema: (schema: string) => {
          expect(schema).toBe('private');
          return {
            rpc: async (name: string, args: unknown) => {
              expect(name).toBe('workspace_active_role_permissions');
              expect(args).toEqual({ p_ws_id: wsId, p_user_id: actor.id });
              return { data: ['admin'], error: null };
            },
          };
        },
        rpc: mocks.databasePermission,
      })
      .mockResolvedValueOnce({
        from: (table: string) => {
          if (table === 'workspace_roles') return { insert: mocks.createRole };
          if (table === 'workspace_role_permissions')
            return { insert: mocks.writePermissions };
          throw new Error(`Unexpected write table ${table}`);
        },
      });
    mocks.createRole.mockReturnValue(selectQuery({ id: 'new-role' }));
    mocks.writePermissions.mockResolvedValue({ error: null });
  });

  it.each([
    { data: false, error: null },
    { data: null, error: { code: '42501' } },
  ])(
    'refuses role creation when the database cannot confirm role management',
    async (result) => {
      mocks.databasePermission.mockResolvedValue(result);

      expect((await createRole()).status).toBe(403);
      expect(mocks.databasePermission).toHaveBeenCalledExactlyOnceWith(
        'has_workspace_permission',
        {
          p_ws_id: wsId,
          p_user_id: actor.id,
          p_permission: 'manage_workspace_roles',
        }
      );
      expect(mocks.createAdminClient).toHaveBeenCalledTimes(1);
      expect(mocks.createRole).not.toHaveBeenCalled();
      expect(mocks.writePermissions).not.toHaveBeenCalled();
    }
  );

  it('blocks a service-client default permission mutation before any write', async () => {
    mocks.databasePermission.mockResolvedValue({ data: false, error: null });

    const response = await updateDefaults(
      new Request('http://localhost/roles/default', {
        method: 'PUT',
        body: JSON.stringify({
          permissions: [{ enabled: true, id: 'manage_workspace_roles' }],
        }),
      }),
      { params: Promise.resolve({ wsId }) }
    );

    expect(response.status).toBe(403);
    expect(mocks.databasePermission).toHaveBeenCalledExactlyOnceWith(
      'has_workspace_permission',
      {
        p_ws_id: wsId,
        p_user_id: actor.id,
        p_permission: 'manage_workspace_roles',
      }
    );
    expect(mocks.createAdminClient).toHaveBeenCalledTimes(1);
  });

  it('creates the role when the database confirms role management', async () => {
    mocks.databasePermission.mockResolvedValue({ data: true, error: null });

    expect((await createRole()).status).toBe(200);
    expect(mocks.createRole).toHaveBeenCalledExactlyOnceWith({
      ws_id: wsId,
      name: 'Role management test',
    });
    expect(mocks.writePermissions).toHaveBeenCalledExactlyOnceWith([
      {
        ws_id: wsId,
        role_id: 'new-role',
        permission: 'manage_workspace_roles',
        enabled: true,
      },
    ]);
  });
});
