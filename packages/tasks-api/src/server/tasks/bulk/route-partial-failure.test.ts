import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  publishTaskRealtime: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn(async () => WS),
  verifyWorkspaceMembershipType: vi.fn(async () => ({
    ok: true,
    membershipType: 'MEMBER',
  })),
}));
vi.mock('../realtime-broadcast', () => ({
  publishTaskRealtime: mocks.publishTaskRealtime,
}));
vi.mock('../../board-access', () => import('./member-edit.test-fixture'));

import { handleTaskBulkRoutePOST } from './route';

const WS = '00000000-0000-4000-8000-00000000000a';
const BOARD = '00000000-0000-4000-8000-000000000010';
const LIST = '00000000-0000-4000-8000-000000000011';
const OK_TASK = '00000000-0000-4000-8000-000000000101';
const FOREIGN_TASK = '00000000-0000-4000-8000-000000000102';
const FAILING_TASK = '00000000-0000-4000-8000-000000000103';
const USER_ID = '00000000-0000-4000-8000-000000000999';

const row = (id: string) => ({
  id,
  list_id: LIST,
  completed: false,
  completed_at: null,
  closed_at: null,
  task_lists: {
    status: 'active',
    board_id: BOARD,
    workspace_boards: { ws_id: WS },
  },
});

function createAdmin() {
  const taskFilters: unknown[][] = [];
  const rpc = vi.fn(async (name: string, args: { p_task_id?: string }) => {
    if (name === 'update_task_fields_with_actor') {
      return args.p_task_id === FAILING_TASK
        ? { data: null, error: new Error('write rejected') }
        : { data: [{ id: args.p_task_id }], error: null };
    }
    return { data: [], error: null };
  });
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'is']) {
      query[method] = (...args: unknown[]) => {
        if (table === 'tasks') taskFilters.push([method, ...args]);
        return query;
      };
    }
    // Only rows from the route workspace come back, as the inner join on
    // workspace_boards.ws_id would return them.
    query.then = (resolve: (value: unknown) => unknown) =>
      resolve({
        data: table === 'tasks' ? [row(OK_TASK), row(FAILING_TASK)] : [],
        error: null,
      });
    return query;
  };
  return { client: { from, rpc }, rpc, taskFilters };
}

describe('task bulk partial failure reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('accounts for every requested task as either succeeded or failed', async () => {
    const admin = createAdmin();
    mocks.createAdminClient.mockResolvedValue(admin.client);

    const response = await handleTaskBulkRoutePOST(
      new NextRequest(`http://localhost/api/v1/workspaces/${WS}/tasks/bulk`, {
        method: 'POST',
        body: JSON.stringify({
          taskIds: [OK_TASK, FOREIGN_TASK, OK_TASK, FAILING_TASK],
          operation: { type: 'update_fields', updates: { priority: 'high' } },
        }),
      }),
      { params: Promise.resolve({ wsId: WS }) },
      { supabase: {} as never, user: { id: USER_ID } as never }
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      taskIds: [OK_TASK, FOREIGN_TASK, FAILING_TASK],
      successCount: 1,
      failCount: 2,
      succeededTaskIds: [OK_TASK],
      failures: [
        { taskId: FOREIGN_TASK, error: 'Task not found' },
        { taskId: FAILING_TASK, error: 'write rejected' },
      ],
    });
    expect(body.successCount + body.failCount).toBe(body.taskIds.length);

    expect(admin.taskFilters).toContainEqual([
      'eq',
      'task_lists.workspace_boards.ws_id',
      WS,
    ]);
    const writtenTaskIds = admin.rpc.mock.calls
      .filter(([name]) => name === 'update_task_fields_with_actor')
      .map(([, args]) => args.p_task_id);
    expect(writtenTaskIds).toEqual([OK_TASK, FAILING_TASK]);
    expect(mocks.publishTaskRealtime).toHaveBeenCalledWith(
      expect.objectContaining({ taskIds: [OK_TASK] })
    );
  });
});
