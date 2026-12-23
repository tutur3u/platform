import { beforeEach, describe, expect, it, vi } from 'vitest';

const MEMBER_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; args: unknown[] }>,
  creatorId: 'owner-user',
  workspaceMemberIds: [] as string[],
  resolveWorkspaceRouteAccess: vi.fn(),
  rolePermissions: [] as Array<{
    permission: string;
    role_id: string;
    ws_id: string;
  }>,
  roleWorkspaceId: 'workspace-id',
}));

vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: mocks.resolveWorkspaceRouteAccess,
}));

function createQuery(table: string) {
  const single = () => {
    if (table === 'workspace_roles') {
      return {
        data: { id: 'role-id', ws_id: mocks.roleWorkspaceId },
        error: null,
      };
    }
    if (table === 'workspaces') {
      return { data: { creator_id: mocks.creatorId }, error: null };
    }
    return { data: null, error: null };
  };
  const query: Record<string, unknown> = {};
  for (const op of ['select', 'eq', 'in', 'or', 'insert']) {
    query[op] = vi.fn((...args: unknown[]) => {
      mocks.calls.push({ table, op, args });
      return query;
    });
  }
  query.maybeSingle = vi.fn(async () => single());
  query.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(
      table === 'workspace_role_permissions'
        ? { data: mocks.rolePermissions, error: null }
        : table === 'workspace_members'
          ? {
              data: mocks.workspaceMemberIds.map((user_id) => ({ user_id })),
              error: null,
            }
          : table === 'workspace_roles'
            ? {
                data: [{ id: 'role-id', ws_id: mocks.roleWorkspaceId }],
                error: null,
              }
            : { data: null, error: null }
    ).then(resolve);
  return query;
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: vi.fn((table: string) => createQuery(table)),
  })),
}));

import { POST } from './route';

function addMembers(memberIds = [MEMBER_ID]) {
  return POST(
    new Request('http://localhost/roles/role-id/members', {
      body: JSON.stringify({ memberIds }),
      method: 'POST',
    }),
    { params: Promise.resolve({ roleId: 'role-id', wsId: 'workspace-id' }) }
  );
}

const memberInserted = () =>
  mocks.calls.some(
    (call) => call.table === 'workspace_role_members' && call.op === 'insert'
  );

describe('workspace role members route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.calls.length = 0;
    mocks.creatorId = 'owner-user';
    mocks.workspaceMemberIds = [MEMBER_ID];
    mocks.rolePermissions = [];
    mocks.roleWorkspaceId = 'workspace-id';
    mocks.resolveWorkspaceRouteAccess.mockResolvedValue({
      ok: true,
      permissions: { wsId: 'workspace-id' },
      user: { id: 'admin-user' },
    });
  });

  it('adds members to an ordinary role', async () => {
    const response = await addMembers();

    expect(response.status).toBe(200);
    expect(memberInserted()).toBe(true);
  });

  it('rejects the whole batch if any requested member is outside the workspace', async () => {
    const memberIds = [MEMBER_ID, '22222222-2222-4222-8222-222222222222'];
    const response = await addMembers(memberIds);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid workspace members',
    });
    expect(
      mocks.calls.filter(({ table }) => table === 'workspace_members')
    ).toEqual([
      { table: 'workspace_members', op: 'select', args: ['user_id'] },
      { table: 'workspace_members', op: 'eq', args: ['ws_id', 'workspace-id'] },
      { table: 'workspace_members', op: 'eq', args: ['type', 'MEMBER'] },
      { table: 'workspace_members', op: 'in', args: ['user_id', memberIds] },
    ]);
    expect(memberInserted()).toBe(false);
  });

  it('accepts a batch of 100 workspace members', async () => {
    const memberIds = Array.from(
      { length: 100 },
      (_, index) => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`
    );
    mocks.workspaceMemberIds = memberIds;

    const response = await addMembers(memberIds);

    expect(response.status).toBe(200);
    expect(mocks.calls).toContainEqual({
      table: 'workspace_role_members',
      op: 'insert',
      args: [memberIds.map((user_id) => ({ user_id, role_id: 'role-id' }))],
    });
  });

  it('rejects more than 100 request entries before checking membership', async () => {
    const response = await addMembers(Array<string>(101).fill(MEMBER_ID));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid request',
    });
    expect(mocks.calls.some(({ table }) => table === 'workspace_members')).toBe(
      false
    );
    expect(memberInserted()).toBe(false);
  });

  it('rejects a non-creator adding members to a manage_subscription role', async () => {
    mocks.rolePermissions = [
      {
        permission: 'manage_subscription',
        role_id: 'role-id',
        ws_id: 'workspace-id',
      },
    ];

    const response = await addMembers();

    expect(response.status).toBe(403);
    expect(memberInserted()).toBe(false);
  });

  it('lets the workspace creator add members to a manage_subscription role', async () => {
    mocks.rolePermissions = [
      {
        permission: 'manage_subscription',
        role_id: 'role-id',
        ws_id: 'workspace-id',
      },
    ];
    mocks.creatorId = 'admin-user';

    const response = await addMembers();

    expect(response.status).toBe(200);
    expect(memberInserted()).toBe(true);
  });

  it('rejects a role whose own workspace differs from the route workspace', async () => {
    mocks.roleWorkspaceId = 'workspace-a';
    mocks.rolePermissions = [
      {
        permission: 'manage_subscription',
        role_id: 'role-id',
        ws_id: 'workspace-a',
      },
    ];

    const response = await addMembers();

    expect(response.status).toBe(404);
    expect(memberInserted()).toBe(false);
  });
});
