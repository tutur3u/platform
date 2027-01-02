import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ members: vi.fn(), seat: vi.fn() }));
vi.mock('@tuturuuu/apis/members/member-seat', () => ({
  revokeSeatFromMember: mocks.seat,
}));
vi.mock('@/lib/workspace-members', () => ({
  getWorkspaceMembers: mocks.members,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/auth/app-coordination', () => ({
  getBearerAppCoordinationToken: vi.fn(),
  verifyAppCoordinationToken: vi.fn(),
}));
vi.mock('@tuturuuu/payment-core/seat-limits', () => ({
  getEffectiveAvailableSeats: vi.fn(),
}));
vi.mock('@/lib/app-coordination/external-apps', () => ({
  getExternalAppById: vi.fn(),
}));

import { removeExternalAppWorkspaceMember } from './workspace-members';

const creator = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const member = 'fedcbafe-dcba-4fed-8cba-fedcbafedcba';
const actor = 'aabbccdd-aabb-4ccd-8aab-aabbccddeeff';
type Row = Record<string, unknown>;
const filters: Array<[string, string, unknown]> = [];
const writes: string[] = [];
const shares = new Map<string, Row[]>();
const uuidValue = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[{}-]/g, '').toLowerCase() : value;
function query(table: string) {
  let rows: Row[] =
    table === 'workspaces'
      ? [{ id: 'ws-a', creator_id: creator, personal: true }]
      : (shares.get(table) ?? []);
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
    in: () => q,
    ilike: () => q,
    limit: () => q,
    order: () => q,
    single: async () => ({ data: rows[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (
      resolve: (value: { data: Row[]; error: null; count: number }) => unknown
    ) =>
      Promise.resolve(resolve({ data: rows, error: null, count: rows.length })),
  };
  return q;
}
const getUserById = vi.fn();
const admin = {
  auth: { admin: { getUserById } },
  from: vi.fn(query),
  rpc: vi.fn(),
};

function fixture(id: string, isCreator = false, isAdmin = false) {
  return {
    id,
    is_creator: isCreator,
    pending: false,
    avatar_url: null,
    display_name: 'Member',
    email: 'member@example.invalid',
    default_permissions: [],
    roles: isAdmin
      ? [{ id: 'role', permissions: [{ permission: 'admin', enabled: true }] }]
      : [],
  };
}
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

function call(userId: string | null, email?: string) {
  return removeExternalAppWorkspaceMember({
    access: {
      admin,
      normalizedWorkspaceId: 'ws-a',
      user: { id: actor, email: 'actor@example.invalid' },
    } as never,
    request: new Request('https://example.invalid/members/access', {
      method: 'DELETE',
      body: JSON.stringify({
        ...(userId === null ? {} : { userId }),
        ...(email ? { email } : {}),
      }),
    }),
  });
}
describe('external app member removal target identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    writes.length = 0;
    shares.clear();
    getUserById.mockResolvedValue({
      data: {
        user: {
          id: member,
          email: 'member@example.invalid',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
        },
      },
      error: null,
    });
    admin.rpc.mockReset();
    admin.rpc.mockImplementation(
      async (_name, args: { p_user_id: string }) => ({
        data:
          args.p_user_id === creator
            ? 'creator_protected'
            : args.p_user_id === actor
              ? 'self_protected'
              : 'removed',
        error: null,
      })
    );
    mocks.members.mockResolvedValue([
      fixture(creator, true),
      fixture(member),
      fixture(actor),
    ]);
  });
  it.each([creator, creator.toUpperCase()])(
    'preserves creator protection for canonical UUID identity',
    async (id) => {
      const response = await call(id);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: 'Workspace creator access cannot be changed here',
      });
      expectInvitationsUntouched();
      expect(writes).toEqual([]);
    }
  );
  it.each([actor, actor.toUpperCase()])(
    'preserves self protection',
    async (id) => {
      const response = await call(id);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: 'Cannot change your own access',
      });
      expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
        'remove_workspace_member_guarded_in_mode',
        {
          p_actor_id: actor,
          p_guard_self: true,
          p_mode: 'external_app',
          p_user_id: actor,
          p_ws_id: 'ws-a',
        }
      );
      expectInvitationsUntouched();
      expect(writes).toEqual([]);
    }
  );
  it.each([member, member.toUpperCase()])(
    'preserves last-admin protection',
    async (id) => {
      admin.rpc.mockResolvedValue({ data: 'last_admin', error: null });
      const response = await call(id);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: 'At least one workspace admin is required',
      });
      expectInvitationsUntouched();
      expect(writes).toEqual([]);
      expect(mocks.seat).not.toHaveBeenCalled();
    }
  );
  it.each([`{${creator}}`, creator.replaceAll('-', ''), 'not-a-uuid'])(
    'rejects noncanonical member identifier syntax',
    async (id) => {
      const response = await call(id);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        message: 'Missing member identifier',
      });
      expect(admin.rpc).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    }
  );
  it.each([member, member.toUpperCase()])(
    'uses the canonical target for scoped deletion',
    async (id) => {
      expect((await call(id)).status).toBe(200);
      expect(mocks.seat.mock.calls.map((args) => args.slice(2))).toEqual([
        ['ws-a', member],
      ]);
      expect(admin.rpc).toHaveBeenCalledExactlyOnceWith(
        'remove_workspace_member_guarded_in_mode',
        {
          p_actor_id: actor,
          p_guard_self: true,
          p_mode: 'external_app',
          p_user_id: member,
          p_ws_id: 'ws-a',
        }
      );
      expect(admin.rpc.mock.invocationCallOrder[0]).toBeLessThan(
        invitationOrder()
      );
      expect(filters).toContainEqual(['workspace_invites', 'user_id', member]);
      expect(writes).toEqual(['workspace_invites']);
    }
  );
  it.each([
    [
      'last_manager',
      409,
      {
        code: 'WORKSPACE_LAST_MANAGER',
        message: 'At least one member must be able to manage members',
      },
    ],
    ['forbidden', 403, { error: 'Forbidden' }],
    ['unexpected', 500, { message: 'Error removing workspace access' }],
  ])(
    'maps %s without cancellation or direct removal',
    async (data, status, body) => {
      admin.rpc.mockResolvedValue({ data, error: null });
      const response = await call(member, 'invite@example.invalid');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(body);
      expectInvitationsUntouched();
    }
  );

  it('preserves access records on an RPC error', async () => {
    admin.rpc.mockResolvedValue({
      data: 'removed',
      error: new Error('unavailable'),
    });
    const response = await call(member, 'invite@example.invalid');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Error removing workspace access',
    });
    expectInvitationsUntouched();
  });

  it('cancels a direct invitation when membership is already absent', async () => {
    mocks.members.mockResolvedValue([fixture(creator, true), fixture(actor)]);
    admin.rpc.mockResolvedValue({ data: 'not_found', error: null });
    const response = await call(member);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'success' });
    expect(writes).toEqual(['workspace_invites']);
  });

  it('keeps the last-admin check for a listed board guest without membership', async () => {
    mocks.members.mockResolvedValue([
      { ...fixture(member), direct_board_guest: true },
      fixture(actor),
    ]);
    admin.rpc.mockResolvedValue({ data: 'not_found', error: null });

    const response = await call(member);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      message: 'At least one workspace admin is required',
    });
    expectInvitationsUntouched();
  });

  it('cancels both invitations only after a matching membership is removed', async () => {
    const response = await call(member, 'invite@example.invalid');
    expect(response.status).toBe(200);
    expect(writes).toEqual(['workspace_invites', 'workspace_email_invites']);
    expect(admin.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      invitationOrder()
    );
    expect(admin.from).not.toHaveBeenCalledWith(
      'workspace_members_and_invites'
    );
  });

  describe('shares of the removed member', () => {
    beforeEach(() => {
      shares.set('task_board_shares', [
        {
          id: 'share-1',
          shared_with_user_id: member,
          'workspace_boards.ws_id': 'ws-a',
        },
      ]);
    });

    it('end before the membership', async () => {
      const response = await call(member);

      expect(response.status).toBe(200);
      expect(writes).toEqual(['task_board_shares', 'workspace_invites']);
      expect(getUserById).toHaveBeenCalledExactlyOnceWith(member);
      expect(getUserById.mock.invocationCallOrder[0]).toBeLessThan(
        admin.rpc.mock.invocationCallOrder[0]!
      );
    });

    it('keep the membership when they cannot be ended', async () => {
      getUserById.mockResolvedValue({
        data: { user: null },
        error: { code: 'unexpected_failure' },
      });

      const response = await call(member);

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        message: 'Error removing workspace access',
      });
      expect(admin.rpc).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    });

    it('are named in a refusal that follows', async () => {
      admin.rpc.mockResolvedValue({ data: 'last_admin', error: null });

      const response = await call(member);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message:
          'At least one workspace admin is required. Their shares in this workspace have already ended.',
        shares_ended: true,
      });
    });

    it('stay when someone names themselves', async () => {
      expect((await call(actor)).status).toBe(403);
      expect(getUserById).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    });
  });

  it('retains email-only invitation removal', async () => {
    expect((await call(null, 'invite@example.invalid')).status).toBe(200);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(writes).toEqual(['workspace_email_invites']);
  });
});
