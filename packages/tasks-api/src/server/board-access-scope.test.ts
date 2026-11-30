import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));

import { resolveTaskBoardAccess } from './board-access';

const WS_A = '00000000-0000-4000-8000-00000000000a';
const WS_B = '00000000-0000-4000-8000-00000000000b';
const BOARD_B = '00000000-0000-4000-8000-0000000000b1';
const LIST_B = '00000000-0000-4000-8000-0000000000b3';
const user = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'member-a@example.com',
} as SupabaseUser;

type Result = { data: unknown; error: unknown };

function createAdmin(queues: Record<string, Result[]>) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const chain = (table: string, result: Result): unknown => {
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'is', 'order']) {
      query[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return query;
      };
    }
    query.maybeSingle = async () => result;
    query.then = (resolve: (value: Result) => unknown) => resolve(result);
    return query;
  };
  const client = {
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: user.email,
              email_confirmed_at: '2026-01-01T00:00:00.000Z',
            },
          },
          error: null,
        }),
      },
    },
    from: (table: string) =>
      chain(table, queues[table]?.shift() ?? { data: [], error: null }),
  } as unknown as TypedSupabaseClient;
  return { calls, client };
}

describe('task board access workspace scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => true,
    });
    // The caller is a full member of workspace A only.
    mocks.verifyWorkspaceMembershipType.mockImplementation(
      async ({ wsId }: { wsId: string }) =>
        wsId === WS_A ? { ok: true, membershipType: 'MEMBER' } : { ok: false }
    );
  });

  it('checks membership in the list owner workspace, not the workspace named by the route', async () => {
    const admin = createAdmin({
      task_lists: [
        {
          data: {
            id: LIST_B,
            board_id: BOARD_B,
            workspace_boards: { id: BOARD_B, ws_id: WS_B },
          },
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      listId: LIST_B,
      requiredPermission: 'view',
      sbAdmin: admin.client,
      supabase: admin.client,
      user,
      wsId: WS_A,
    });

    expect(result).toMatchObject({
      error: expect.objectContaining({ status: 403 }),
    });
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS_B, userId: user.id })
    );
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS_A })
    );
  });

  it('scopes direct-share lookups to the target board and its workspace', async () => {
    const admin = createAdmin({
      workspace_boards: [{ data: { id: BOARD_B, ws_id: WS_B }, error: null }],
      task_board_shares: [
        { data: [], error: null },
        { data: [], error: null },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: BOARD_B,
      requiredPermission: 'view',
      sbAdmin: admin.client,
      supabase: admin.client,
      user,
      wsId: WS_A,
    });

    expect(result).toMatchObject({
      error: expect.objectContaining({ status: 403 }),
    });
    const shareFilters = admin.calls.filter(
      (call) => call.table === 'task_board_shares'
    );
    for (const recipientFilter of [
      ['shared_with_user_id', user.id],
      ['shared_with_email', 'member-a@example.com'],
    ]) {
      expect(shareFilters).toContainEqual({
        table: 'task_board_shares',
        method: 'eq',
        args: recipientFilter,
      });
    }
    expect(
      shareFilters.filter(
        (call) =>
          call.method === 'eq' &&
          call.args[0] === 'workspace_boards.ws_id' &&
          call.args[1] === WS_B
      )
    ).toHaveLength(2);
    expect(
      shareFilters.filter(
        (call) =>
          call.method === 'in' &&
          call.args[0] === 'board_id' &&
          JSON.stringify(call.args[1]) === JSON.stringify([BOARD_B])
      )
    ).toHaveLength(2);
  });
});
