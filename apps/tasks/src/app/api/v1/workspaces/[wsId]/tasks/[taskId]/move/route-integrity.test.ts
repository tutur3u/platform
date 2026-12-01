import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  membership: vi.fn(),
  normalize: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolve,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalize,
  verifyWorkspaceMembershipType: mocks.membership,
}));

// Callers in these fixtures hold manage_projects; the edit policy itself is
// covered in route-edit-policy.test.ts.
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  resolveTaskBoardAccess: vi.fn(async ({ wsId }: { wsId: string }) => ({
    access: { mode: 'member', permission: 'edit' },
    wsId,
  })),
}));

import { POST } from './route';

const WS = '00000000-0000-4000-8000-00000000000a';
const OTHER_WS = '00000000-0000-4000-8000-00000000000b';
const TASK = '00000000-0000-4000-8000-000000000001';
const SOURCE_BOARD = '00000000-0000-4000-8000-000000000010';
const TARGET_BOARD = '00000000-0000-4000-8000-000000000020';
const TARGET_LIST = '00000000-0000-4000-8000-000000000021';

type Row = Record<string, unknown> | null;
type RpcCall = { name: string; args: Record<string, unknown> };

/**
 * A small admin-client fake: `tasks` reads honour `deleted_at` filters the way
 * PostgREST would, and the move RPC honours `p_require_active` the way the
 * database function does. `rpcCalls` records every attempted write and
 * `applied` the ones that changed a row. `trashAfterRead` trashes the task
 * between the route's read and its write; `rpcError` fails the write.
 * `legacySchema` answers PGRST202 to calls carrying `p_require_active`, as
 * PostgREST does before the require_active migration applies; `tableWrites`
 * records direct `tasks` updates with their `deleted_at` filter.
 */
function arrange({
  task,
  list,
  trashAfterRead = false,
  rpcError = null,
  legacySchema = false,
}: {
  task: Row;
  list: Row;
  trashAfterRead?: boolean;
  rpcError?: Record<string, unknown> | null;
  legacySchema?: boolean;
}) {
  const rpcCalls: RpcCall[] = [];
  const applied: RpcCall[] = [];
  const tableWrites: Array<{
    payload: Record<string, unknown>;
    hidesTrashed: boolean;
    applied: boolean;
  }> = [];
  let taskReads = 0;
  let deletedAt = task?.deleted_at ?? null;
  const rpc = (name: string, args: Record<string, unknown>) => ({
    maybeSingle: async () => {
      rpcCalls.push({ name, args });
      if (rpcError) return { data: null, error: rpcError };
      if (legacySchema && 'p_require_active' in args) {
        return { data: null, error: { code: 'PGRST202' } };
      }
      if (args.p_require_active === true && deletedAt) {
        return { data: null, error: null };
      }
      applied.push({ name, args });
      return { data: { id: TASK, list_id: TARGET_LIST }, error: null };
    },
  });
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let payload: Record<string, unknown> | null = null;
    const query = {
      update: (values: Record<string, unknown>) => {
        payload = values;
        return query;
      },
      select: () => query,
      eq: () => query,
      is: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      maybeSingle: async () => {
        if (table === 'task_lists') return { data: list, error: null };
        const hidesTrashed = filters.some(
          ([column, value]) => column === 'deleted_at' && value === null
        );
        if (payload) {
          const writes = !(hidesTrashed && deletedAt);
          tableWrites.push({ payload, hidesTrashed, applied: writes });
          return writes
            ? { data: { id: TASK, list_id: payload.list_id }, error: null }
            : { data: null, error: null };
        }
        taskReads += 1;
        if (!task || (hidesTrashed && deletedAt)) {
          return { data: null, error: null };
        }
        if (trashAfterRead) deletedAt = '2026-11-29T00:00:00.000Z';
        return {
          data:
            taskReads === 1
              ? task
              : { ...task, list_id: TARGET_LIST, name: 'T' },
          error: null,
        };
      },
    };
    return query;
  };
  mocks.createAdminClient.mockResolvedValue({ from, rpc });
  return { applied, rpcCalls, tableWrites };
}

const sourceTask = (overrides: Record<string, unknown> = {}) => ({
  id: TASK,
  list_id: '00000000-0000-4000-8000-000000000011',
  completed: false,
  completed_at: null,
  closed_at: null,
  deleted_at: null,
  task_lists: {
    status: 'active',
    board_id: SOURCE_BOARD,
    workspace_boards: { ws_id: WS },
  },
  ...overrides,
});

const targetList = (overrides: Record<string, unknown> = {}) => ({
  id: TARGET_LIST,
  board_id: TARGET_BOARD,
  status: 'active',
  deleted: false,
  workspace_boards: { ws_id: WS },
  ...overrides,
});

async function move(body: Record<string, unknown> = {}) {
  const response = await POST(
    new Request('https://tasks.example.com/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ list_id: TARGET_LIST, ...body }),
    }),
    { params: Promise.resolve({ wsId: WS, taskId: TASK }) }
  );
  return response!;
}

describe('task move data integrity', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolve.mockResolvedValue({
      user: { id: 'user-1' },
      authError: null,
      supabase: {},
    });
    mocks.normalize.mockResolvedValue(WS);
    mocks.membership.mockResolvedValue({ ok: true });
  });

  it('moves across boards through the actor RPC that records task history', async () => {
    const { rpcCalls } = arrange({ task: sourceTask(), list: targetList() });

    const response = await move({ target_board_id: TARGET_BOARD });

    expect(response.status).toBe(200);
    expect(rpcCalls).toEqual([
      {
        name: 'update_task_fields_with_actor',
        args: {
          p_task_id: TASK,
          p_task_updates: {
            list_id: TARGET_LIST,
            closed_at: null,
            completed: false,
            completed_at: null,
          },
          p_actor_user_id: 'user-1',
          p_require_active: true,
        },
      },
    ]);
    await expect(response.json()).resolves.toMatchObject({
      movedToDifferentBoard: true,
      sourceBoardId: SOURCE_BOARD,
      targetBoardId: TARGET_BOARD,
    });
  });

  it('attributes a same-board move to the signed-in actor', async () => {
    const { applied, tableWrites } = arrange({
      task: sourceTask(),
      list: targetList({ board_id: SOURCE_BOARD }),
    });

    const response = await move();

    expect(response.status).toBe(200);
    expect(tableWrites).toEqual([]);
    expect(applied).toEqual([
      {
        name: 'update_task_fields_with_actor',
        args: expect.objectContaining({
          p_task_id: TASK,
          p_task_updates: expect.objectContaining({ list_id: TARGET_LIST }),
          p_actor_user_id: 'user-1',
        }),
      },
    ]);
  });

  it.each([
    [
      'outside the workspace',
      sourceTask({
        task_lists: {
          status: 'active',
          board_id: SOURCE_BOARD,
          workspace_boards: { ws_id: OTHER_WS },
        },
      }),
    ],
    ['missing', null],
  ])('returns the same 404 when the source task is %s', async (_case, task) => {
    const { rpcCalls, tableWrites } = arrange({ task, list: targetList() });

    const response = await move();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'Task not found' });
    expect(rpcCalls).toEqual([]);
    expect(tableWrites).toEqual([]);
  });

  describe('before the require_active migration applies', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it('writes a cross-board move directly, clearing the number and keeping the trashed guard', async () => {
      const { applied, rpcCalls, tableWrites } = arrange({
        task: sourceTask(),
        list: targetList(),
        legacySchema: true,
      });

      const response = await move({ target_board_id: TARGET_BOARD });

      expect(response.status).toBe(200);
      expect(rpcCalls).toHaveLength(1);
      expect(applied).toEqual([]);
      expect(tableWrites).toEqual([
        {
          payload: {
            list_id: TARGET_LIST,
            closed_at: null,
            completed: false,
            completed_at: null,
            display_number: null,
          },
          hidesTrashed: true,
          applied: true,
        },
      ]);
    });

    it('keeps the number on a same-board move', async () => {
      const { tableWrites } = arrange({
        task: sourceTask(),
        list: targetList({ board_id: SOURCE_BOARD }),
        legacySchema: true,
      });

      const response = await move();

      expect(response.status).toBe(200);
      expect(tableWrites[0]?.payload).not.toHaveProperty('display_number');
    });

    it('returns 404 for a task trashed after the read', async () => {
      const { tableWrites } = arrange({
        task: sourceTask(),
        list: targetList(),
        trashAfterRead: true,
        legacySchema: true,
      });

      const response = await move({ target_board_id: TARGET_BOARD });

      expect(response.status).toBe(404);
      expect(tableWrites).toEqual([
        expect.objectContaining({ hidesTrashed: true, applied: false }),
      ]);
    });
  });

  it('sends completed false for a task whose completed is null', async () => {
    const { rpcCalls } = arrange({
      task: sourceTask({ completed: null }),
      list: targetList(),
    });

    const response = await move();

    expect(response.status).toBe(200);
    expect(rpcCalls[0]?.args.p_task_updates).toMatchObject({
      completed: false,
    });
  });

  it('does not move a trashed task onto another board', async () => {
    const { rpcCalls } = arrange({
      task: sourceTask({ deleted_at: '2026-11-29T00:00:00.000Z' }),
      list: targetList(),
    });

    const response = await move();

    expect(response.status).toBe(404);
    expect(rpcCalls).toEqual([]);
  });

  it('returns 404 when the RPC writes no row for a task trashed after the read', async () => {
    const { applied, rpcCalls } = arrange({
      task: sourceTask(),
      list: targetList(),
      trashAfterRead: true,
    });

    const response = await move({ target_board_id: TARGET_BOARD });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found',
    });
    expect(rpcCalls).toHaveLength(1);
    expect(applied).toEqual([]);
  });

  it('maps a capacity rule violation to the same 409 as PUT', async () => {
    const violation = {
      ruleId: 'rule-1',
      ruleName: 'WIP',
      metric: 'task_count',
      currentValue: 3,
      attemptedValue: 4,
      limit: 3,
    };
    arrange({
      task: sourceTask(),
      list: targetList(),
      rpcError: {
        code: 'P0001',
        message: 'TASK_CAPACITY_EXCEEDED',
        details: JSON.stringify(violation),
      },
    });

    const response = await move();

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'TASK_CAPACITY_EXCEEDED',
      violations: [violation],
    });
  });

  it('keeps other write failures as a 500', async () => {
    arrange({
      task: sourceTask(),
      list: targetList(),
      rpcError: { code: '23505', message: 'duplicate key value' },
    });

    const response = await move();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to move task',
    });
  });

  it.each([
    [
      'a list in another workspace',
      targetList({ workspace_boards: { ws_id: OTHER_WS } }),
      {},
      404,
    ],
    ['an archived list', targetList({ deleted: true }), {}, 400],
    [
      'a list outside the requested target board',
      targetList(),
      { target_board_id: SOURCE_BOARD },
      400,
    ],
  ])('refuses %s without writing', async (_case, list, body, status) => {
    const { rpcCalls } = arrange({ task: sourceTask(), list });

    const response = await move(body);

    expect(response.status).toBe(status);
    expect(rpcCalls).toEqual([]);
  });
});
