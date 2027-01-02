import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  permissions: vi.fn(),
  polar: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-a',
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: mocks.polar,
}));

import { GUARD_WORKSPACE_SELF_REMOVAL } from './guarded-removal';
import { DELETE } from './route';

const creator = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const member = 'fedcbafe-dcba-4fed-8cba-fedcbafedcba';
const otherFullMember = '00000000-0000-4000-8000-000000000001';
let personalWorkspace: boolean;
let workspaceMembers: string[];
type Row = Record<string, unknown>;
const filters: Array<[string, string, unknown]> = [];
const writes: string[] = [];
const tableErrors = new Map<string, Error>();
const uuidValue = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[{}-]/g, '').toLowerCase() : value;
function query(table: string) {
  let rows: Row[] =
    table === 'workspaces'
      ? [{ id: 'ws-a', creator_id: creator, personal: personalWorkspace }]
      : table === 'workspace_members'
        ? workspaceMembers.map((user_id) => ({ ws_id: 'ws-a', user_id }))
        : [];
  const q = {
    select: () => q,
    delete: () => {
      writes.push(table);
      return q;
    },
    eq: (key: string, value: unknown) => {
      filters.push([table, key, value]);
      rows = rows.filter((row) => uuidValue(row[key]) === uuidValue(value));
      return q;
    },
    neq: () => q,
    in: () => q,
    ilike: () => q,
    limit: () => q,
    order: () => q,
    single: async () => ({ data: rows[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (
      resolve: (value: {
        data: Row[];
        error: Error | null;
        count: number;
      }) => unknown
    ) =>
      Promise.resolve(
        resolve({
          data: rows,
          error: tableErrors.get(table) ?? null,
          count: rows.length,
        })
      ),
  };
  return q;
}
// The workspace delete runs through the private erase-and-delete function.
const privateRpc = vi.fn(async (fn: string) => {
  if (fn === 'workspace_has_blocking_subscription')
    return { data: false, error: null };
  writes.push(`rpc:${fn}`);
  return { data: 'deleted', error: null };
});
const admin = {
  auth: {
    admin: {
      getUserById: vi.fn(async (id: string) => ({
        data: { user: { id } },
        error: null,
      })),
    },
  },
  from: vi.fn(query),
  rpc: vi.fn(),
  schema: vi.fn(() => ({ rpc: privateRpc })),
};

/** A refused removal keeps every invitation. */
function expectInvitationsUntouched() {
  expect(admin.from).not.toHaveBeenCalledWith('workspace_invites');
  expect(admin.from).not.toHaveBeenCalledWith('workspace_email_invites');
}
/** When the route first turned to the invitations. */
function invitationOrder() {
  const call = admin.from.mock.calls.findIndex(
    ([table]) => table === 'workspace_invites'
  );
  return admin.from.mock.invocationCallOrder[call]!;
}

function call(userId: string | null, email?: string, actorId = 'actor') {
  const params = new URLSearchParams();
  if (userId !== null) params.set('id', userId);
  if (email) params.set('email', email);
  return DELETE(
    new NextRequest(`https://example.invalid/members?${params}`, {
      method: 'DELETE',
    }),
    { params: Promise.resolve({ wsId: 'ws-a' }) },
    { supabase: {} as never, user: { id: actorId } }
  );
}
describe('member removal target identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    writes.length = 0;
    tableErrors.clear();
    personalWorkspace = true;
    workspaceMembers = [];
    admin.rpc.mockReset();
    admin.rpc.mockImplementation(
      async (_name, input: { p_user_id: string }) => ({
        data: input.p_user_id === creator ? 'creator_protected' : 'removed',
        error: null,
      })
    );
    mocks.admin.mockResolvedValue(admin);
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
  });
  it.each([creator, creator.toUpperCase()])(
    'preserves creator protection for canonical UUID identity',
    async (id) => {
      const response = await call(id);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        code: 'WORKSPACE_CREATOR_PROTECTED',
        message: 'Workspace creator cannot be removed',
      });
      expectInvitationsUntouched();
      expect(writes).toEqual([]);
    }
  );
  it.each([`{${creator}}`, creator.replaceAll('-', ''), 'not-a-uuid'])(
    'rejects noncanonical member identifier syntax',
    async (id) => {
      const response = await call(id);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ message: 'Invalid member id' });
      expect(admin.rpc).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    }
  );
  it.each([member, member.toUpperCase()])(
    'uses the canonical target for every scoped member and invite deletion',
    async (id) => {
      expect((await call(id)).status).toBe(200);
      expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
        'remove_workspace_member_guarded_in_mode',
        {
          p_actor_id: 'actor',
          p_guard_self: GUARD_WORKSPACE_SELF_REMOVAL,
          p_mode: 'workspace',
          p_user_id: member,
          p_ws_id: 'ws-a',
        }
      );
      expect(GUARD_WORKSPACE_SELF_REMOVAL).toBe(true);
      expect(filters).toContainEqual(['workspace_invites', 'user_id', member]);
      expect(admin.rpc.mock.invocationCallOrder[0]).toBeLessThan(
        invitationOrder()
      );
      expect(writes).toEqual(['workspace_invites']);
    }
  );
  it.each([
    ['forbidden', 403, { message: 'Forbidden' }],
    [
      'last_manager',
      409,
      {
        code: 'WORKSPACE_LAST_MANAGER',
        message: 'At least one member must be able to manage members',
      },
    ],
    ['unknown', 500, { message: 'Error deleting workspace member' }],
    ['self_protected', 500, { message: 'Error deleting workspace member' }],
    ['last_admin', 500, { message: 'Error deleting workspace member' }],
    ['role_protected', 500, { message: 'Error deleting workspace member' }],
    [
      'default_admin_enabled',
      500,
      { message: 'Error deleting workspace member' },
    ],
  ])('keeps access records on response %s', async (data, status, body) => {
    admin.rpc.mockResolvedValue({ data, error: null });
    const response = await call(member);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
    expectInvitationsUntouched();
    expect(writes).toEqual([]);
  });

  it('blocks a sole manager from leaving and allows retry after another member gains access', async () => {
    personalWorkspace = false;
    workspaceMembers = [member, otherFullMember];
    const managers = new Set([member]);
    admin.rpc.mockImplementation(
      async (
        _name,
        input: { p_actor_id: string; p_guard_self: boolean; p_user_id: string }
      ) => {
        const target = input.p_user_id;
        if (
          input.p_actor_id === target &&
          input.p_guard_self &&
          workspaceMembers.some((id) => id !== target) &&
          [...managers].every((id) => id === target)
        ) {
          return { data: 'last_manager', error: null };
        }

        workspaceMembers = workspaceMembers.filter((id) => id !== target);
        return { data: 'removed', error: null };
      }
    );

    const refused = await call(
      member.toUpperCase(),
      'member@example.invalid',
      member
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      code: 'WORKSPACE_LAST_MANAGER',
      message: 'At least one member must be able to manage members',
    });
    expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
      'remove_workspace_member_guarded_in_mode',
      {
        p_actor_id: member,
        p_guard_self: true,
        p_mode: 'workspace',
        p_user_id: member,
        p_ws_id: 'ws-a',
      }
    );
    expect(workspaceMembers).toEqual([member, otherFullMember]);
    expect(mocks.polar).not.toHaveBeenCalled();
    expect(mocks.admin).toHaveBeenCalledTimes(1);
    expectInvitationsUntouched();
    expect(writes).toEqual([]);

    managers.add(otherFullMember);
    const allowed = await call(member, undefined, member);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({
      message: 'success',
      workspace_deleted: false,
    });
    expect(workspaceMembers).toEqual([otherFullMember]);
    expect(writes).toEqual(['workspace_invites']);
  });

  it('still deletes an empty non-personal workspace after the last full member leaves', async () => {
    personalWorkspace = false;
    workspaceMembers = [member];
    admin.rpc.mockImplementation(async () => {
      workspaceMembers = [];
      return { data: 'removed', error: null };
    });

    const response = await call(member, undefined, member);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      message: 'success',
      workspace_deleted: true,
    });
    expect(admin.rpc).toHaveBeenCalledWith(
      'remove_workspace_member_guarded_in_mode',
      expect.objectContaining({
        p_actor_id: member,
        p_guard_self: true,
        p_user_id: member,
      })
    );
    expect(writes).toEqual([
      'workspace_invites',
      'rpc:delete_workspace_erasing_mira',
    ]);
    expect(privateRpc).toHaveBeenCalledWith('delete_workspace_erasing_mira', {
      p_ws_id: 'ws-a',
      p_only_non_personal: false,
    });
  });

  describe('self-leave without manage_workspace_members', () => {
    beforeEach(() => {
      mocks.permissions.mockResolvedValue({ withoutPermission: () => true });
    });

    it('lets an ordinary member leave through the guarded function', async () => {
      personalWorkspace = false;
      workspaceMembers = [member, otherFullMember];

      const response = await call(member.toUpperCase(), undefined, member);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        message: 'success',
        workspace_deleted: false,
      });
      expect(mocks.permissions).not.toHaveBeenCalled();
      expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
        'remove_workspace_member_guarded_in_mode',
        {
          p_actor_id: member,
          p_guard_self: GUARD_WORKSPACE_SELF_REMOVAL,
          p_mode: 'workspace',
          p_user_id: member,
          p_ws_id: 'ws-a',
        }
      );
      expect(filters).toContainEqual(['workspace_invites', 'user_id', member]);
    });

    it.each([
      ['last_manager', 409, 'WORKSPACE_LAST_MANAGER'],
      ['creator_protected', 409, 'WORKSPACE_CREATOR_PROTECTED'],
    ])(
      'keeps the database refusal %s for a leaving member',
      async (data, status, code) => {
        admin.rpc.mockResolvedValue({ data, error: null });

        const response = await call(member, undefined, member);

        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ code });
        expectInvitationsUntouched();
        expect(writes).toEqual([]);
      }
    );

    it('refuses a non-member who tries to leave', async () => {
      admin.rpc.mockResolvedValue({ data: 'forbidden', error: null });

      const response = await call(member, undefined, member);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ message: 'Forbidden' });
      expectInvitationsUntouched();
      expect(writes).toEqual([]);
    });

    it('still requires the permission to remove another member', async () => {
      const response = await call(otherFullMember, undefined, member);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ message: 'Forbidden' });
      expect(mocks.permissions).toHaveBeenCalledOnce();
      expect(mocks.admin).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('still requires the permission when an invitation email is named', async () => {
      const response = await call(member, 'someone@example.invalid', member);

      expect(response.status).toBe(403);
      expect(mocks.admin).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('still requires the permission to revoke an invitation by email only', async () => {
      const response = await call(null, 'someone@example.invalid', member);

      expect(response.status).toBe(403);
      expect(mocks.admin).not.toHaveBeenCalled();
    });
  });

  it('halts on an RPC error even if a success result is present', async () => {
    admin.rpc.mockResolvedValue({
      data: 'removed',
      error: new Error('DB unavailable'),
    });
    const response = await call(member);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Error deleting workspace member',
    });
    expectInvitationsUntouched();
  });

  it('cleans up a direct invitation when there is no matching member', async () => {
    admin.rpc.mockResolvedValue({ data: 'not_found', error: null });
    const response = await call(member);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      message: 'success',
      workspace_deleted: false,
    });
    expect(writes).toEqual(['workspace_invites']);
  });

  it('reports an invitation cleanup failure after the shares have ended', async () => {
    tableErrors.set('workspace_invites', new Error('invitation write failed'));
    const response = await call(member);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Error deleting workspace member',
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.from).toHaveBeenCalledWith('task_board_shares');
    expect(admin.from).toHaveBeenCalledWith('task_shares');
    expect(admin.from).toHaveBeenCalledWith('task_plan_shares');
    expect(writes).toEqual(['workspace_invites']);
  });

  it('retains email-only invitation removal', async () => {
    expect((await call(null, 'invite@example.invalid')).status).toBe(200);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(writes).toEqual(['workspace_email_invites']);
  });
});
