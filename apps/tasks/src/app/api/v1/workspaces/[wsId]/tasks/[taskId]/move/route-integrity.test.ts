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

/**
 * A small admin-client fake: `tasks` reads and writes honour `deleted_at`
 * filters the way PostgREST would. `updates` records every attempted payload
 * and `applied` the ones that matched a row. `trashAfterRead` trashes the task
 * between the route's read and its write; `updateError` fails the write.
 */
function arrange({
  task,
  list,
  trashAfterRead = false,
  updateError = null,
}: {
  task: Record<string, unknown>;
  list: Row;
  trashAfterRead?: boolean;
  updateError?: Record<string, unknown> | null;
}) {
  const updates: unknown[] = [];
  const applied: unknown[] = [];
  let taskReads = 0;
  let deletedAt = task.deleted_at ?? null;
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let updating = false;
    const query = {
      select: () => query,
      eq: () => query,
      is: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      update: (payload: unknown) => {
        updating = true;
        updates.push(payload);
        return query;
      },
      maybeSingle: async () => {
        if (table === 'task_lists') return { data: list, error: null };
        const hidesTrashed = filters.some(
          ([column, value]) => column === 'deleted_at' && value === null
        );
        if (updating) {
          if (updateError) return { data: null, error: updateError };
          if (hidesTrashed && deletedAt) return { data: null, error: null };
          applied.push(updates.at(-1));
          return { data: { id: TASK, list_id: TARGET_LIST }, error: null };
        }
        taskReads += 1;
        if (hidesTrashed && deletedAt) return { data: null, error: null };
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
  mocks.createAdminClient.mockResolvedValue({ from });
  return { applied, updates };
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

  it('moves across boards and drops the source-board display number', async () => {
    const { updates } = arrange({ task: sourceTask(), list: targetList() });

    const response = await move({ target_board_id: TARGET_BOARD });

    expect(response.status).toBe(200);
    expect(updates).toEqual([
      expect.objectContaining({ list_id: TARGET_LIST, display_number: null }),
    ]);
    await expect(response.json()).resolves.toMatchObject({
      movedToDifferentBoard: true,
      sourceBoardId: SOURCE_BOARD,
      targetBoardId: TARGET_BOARD,
    });
  });

  it('does not move a trashed task onto another board', async () => {
    const { updates } = arrange({
      task: sourceTask({ deleted_at: '2026-11-29T00:00:00.000Z' }),
      list: targetList(),
    });

    const response = await move();

    expect(response.status).toBe(404);
    expect(updates).toEqual([]);
  });

  it('does not move a task trashed between the read and the write', async () => {
    const { applied } = arrange({
      task: sourceTask(),
      list: targetList(),
      trashAfterRead: true,
    });

    const response = await move({ target_board_id: TARGET_BOARD });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found',
    });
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
      updateError: {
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
      updateError: { code: '23505', message: 'duplicate key value' },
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
    const { updates } = arrange({ task: sourceTask(), list });

    const response = await move(body);

    expect(response.status).toBe(status);
    expect(updates).toEqual([]);
  });
});
