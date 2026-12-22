import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTaskListAccessClient,
  type StoredTaskList,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';

// The caller has a member row in the guest workspace and a legacy one in
// another user's personal workspace. They have none in the former workspace.
const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: GUEST_WS_ID, personal: false, creator_id: OTHER_USER_ID },
    { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: OTHER_PERSONAL_WS_ID, personal: true, creator_id: OTHER_USER_ID },
    { id: FORMER_WS_ID, personal: false, creator_id: OTHER_USER_ID },
  ],
  members: [
    { ws_id: GUEST_WS_ID, user_id: USER_ID },
    { ws_id: OTHER_PERSONAL_WS_ID, user_id: USER_ID },
    { ws_id: FORMER_WS_ID, user_id: OTHER_USER_ID },
  ],
};

const listIn = (wsId: string): StoredTaskList => ({
  id: 'list-active',
  name: 'Doing',
  status: 'active',
  board: { id: 'board-1', name: 'Board', ws_id: wsId },
});

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const updateTask = vi.fn();
  const insertStats = vi.fn();
  const from = vi.fn((table: string) => {
    if (table === 'tasks') {
      return {
        update: (values: unknown) => ({
          eq: async (_column: string, id: string) => {
            updateTask(id, values);
            return { error: null };
          },
        }),
      };
    }
    if (table === 'task_lists') {
      const query: Record<string, unknown> = {
        select: () => query,
        eq: () => query,
        order: async () => ({
          data: [
            { id: 'list-active', status: 'active', position: 0 },
            { id: 'list-done', status: 'done', position: 1 },
          ],
          error: null,
        }),
        // The caller's own client may not see the list at all.
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return query;
    }
    if (table === 'mira_pets') {
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { level: 1 }, error: null }),
          }),
        }),
      };
    }
    if (table === 'mira_daily_stats') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        insert: async (values: unknown) => {
          insertStats(values);
          return { error: null };
        },
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });
  return {
    admin: null as unknown,
    insertStats,
    resolveAuthenticatedSessionUser: vi.fn(),
    rpc,
    supabase: { from, rpc },
    updateTask,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
  createClient: vi.fn(() => Promise.resolve(mocks.supabase)),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

async function completeTask(taskId = TASK_ID) {
  const { POST } = await import('./route');
  return POST(
    new Request('http://localhost/api/v1/mira/tasks/complete', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId }),
    })
  );
}

function expectNothingWritten() {
  expect(mocks.updateTask).not.toHaveBeenCalled();
  expect(mocks.insertStats).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalledWith(
    'award_mira_xp',
    expect.anything()
  );
}

describe('POST /api/v1/mira/tasks/complete', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: USER_ID },
      supabase: mocks.supabase,
    });
    // The task is assigned to the caller in every case below.
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'get_user_accessible_tasks'
        ? {
            data: [
              {
                task_id: TASK_ID,
                task_name: 'Assigned task',
                task_description: null,
                task_priority: 'normal',
                task_end_date: null,
                task_list_id: 'list-active',
              },
            ],
            error: null,
          }
        : { data: { level: 1 }, error: null }
    );
  });

  it.each([
    ['their own personal workspace', OWN_PERSONAL_WS_ID],
    ['a workspace where they are a guest', GUEST_WS_ID],
  ])('completes an assigned task in %s', async (_label, wsId) => {
    mocks.admin = createTaskListAccessClient(STORE, [listIn(wsId)]);

    const response = await completeTask();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      task: { id: TASK_ID, list_name: 'Doing', ws_id: wsId },
      xp_earned: 10,
    });
    expect(mocks.updateTask).toHaveBeenCalledWith(TASK_ID, {
      list_id: 'list-done',
    });
  });

  it.each([
    ['a workspace the caller has left', FORMER_WS_ID],
    ["another user's personal workspace", OTHER_PERSONAL_WS_ID],
  ])('answers 404 for an assigned task in %s', async (_label, wsId) => {
    mocks.admin = createTaskListAccessClient(STORE, [listIn(wsId)]);

    const response = await completeTask();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found or you do not have access',
    });
    expectNothingWritten();
  });

  it('answers the same 404 for a task that is not in the list', async () => {
    mocks.admin = createTaskListAccessClient(STORE, [listIn(GUEST_WS_ID)]);

    const response = await completeTask('99999999-9999-4999-8999-999999999999');

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found or you do not have access',
    });
    expectNothingWritten();
  });

  it('answers 500 without writing when a lookup fails', async () => {
    mocks.admin = createTaskListAccessClient(
      { ...STORE, failOn: 'workspace_members' },
      [listIn(GUEST_WS_ID)]
    );
    expect((await completeTask()).status).toBe(500);

    mocks.admin = createTaskListAccessClient(STORE, [listIn(GUEST_WS_ID)], {
      message: 'lookup failed',
    });
    expect((await completeTask()).status).toBe(500);

    expectNothingWritten();
  });
});
