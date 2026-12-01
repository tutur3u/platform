import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  publishTaskRealtime: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthEmail: vi.fn(async () => null),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));
vi.mock('../realtime-broadcast', () => ({
  publishTaskRealtime: mocks.publishTaskRealtime,
}));
vi.mock('../../capacity', () => ({
  loadTaskCapacityWarnings: vi.fn(async () => []),
  parseTaskCapacityViolation: vi.fn(() => null),
}));

import { handleTaskBulkRoutePOST } from './route';

const WS = '00000000-0000-4000-8000-00000000000a';
const BOARD = '00000000-0000-4000-8000-000000000010';
const OTHER_BOARD = '00000000-0000-4000-8000-000000000020';
const LIST = '00000000-0000-4000-8000-000000000011';
const TARGET_LIST = '00000000-0000-4000-8000-000000000012';
const TASK = '00000000-0000-4000-8000-000000000101';
const TRASHED_TASK = '00000000-0000-4000-8000-000000000102';
const LABEL = '00000000-0000-4000-8000-000000000201';
const USER = { id: '00000000-0000-4000-8000-000000000400' } as SupabaseUser;

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

const taskRow = (id = TASK, deletedAt: string | null = null) => ({
  id,
  list_id: LIST,
  completed: false,
  completed_at: null,
  closed_at: null,
  deleted_at: deletedAt,
  task_lists: {
    status: 'active',
    board_id: BOARD,
    workspace_boards: { ws_id: WS },
  },
});

const targetList = (overrides: Record<string, unknown> = {}) => ({
  id: TARGET_LIST,
  board_id: BOARD,
  status: 'active',
  archived: false,
  deleted: false,
  workspace_boards: { ws_id: WS },
  ...overrides,
});

function createClient(queues: Record<string, Result[]>) {
  const calls: Call[] = [];
  const next = (table: string, fallback: unknown) =>
    queues[table]?.shift() ?? { data: fallback, error: null };
  const chain = (table: string): unknown =>
    new Proxy(
      {},
      {
        get(_target, method: string) {
          if (method === 'then') {
            const result = next(table, []);
            return (resolve: (value: Result) => unknown) => resolve(result);
          }
          if (method === 'maybeSingle' || method === 'single') {
            return async () => next(table, null);
          }
          return (...args: unknown[]) => {
            calls.push({ table, method, args });
            return chain(table);
          };
        },
      }
    );
  const client = {
    from: (table: string) => chain(table),
    rpc: (name: string, args: unknown) => {
      calls.push({ table: name, method: 'rpc', args: [args] });
      // Task update RPCs return the written row unless a test queues a result.
      if (!queues[name]?.length) {
        const taskId = (args as { p_task_id?: string }).p_task_id;
        queues[name] = [{ data: [{ id: taskId }], error: null }];
      }
      return chain(name);
    },
  };
  return { calls, client };
}

let admin: ReturnType<typeof createClient>;

function arrange(queues: Record<string, Result[]>) {
  admin = createClient({
    workspace_boards: [{ data: { id: BOARD, ws_id: WS }, error: null }],
    ...queues,
  });
  mocks.createAdminClient.mockResolvedValue(admin.client);
}

const rpcWrites = () => admin.calls.filter((call) => call.method === 'rpc');

function grantManageProjects(granted: boolean) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      granted && permission === 'manage_projects',
  });
}

async function bulk(operation: Record<string, unknown>, taskIds = [TASK]) {
  const session = createClient({
    workspace_task_labels: [{ data: { id: LABEL }, error: null }],
  });
  const response = await handleTaskBulkRoutePOST(
    new NextRequest(`http://localhost/api/v1/workspaces/${WS}/tasks/bulk`, {
      method: 'POST',
      body: JSON.stringify({ taskIds, operation }),
    }),
    { params: Promise.resolve({ wsId: WS }) },
    { supabase: session.client as never, user: USER }
  );
  return { response, body: await response.json() };
}

const moveOperation = { type: 'move_to_list', listId: TARGET_LIST };

describe('task bulk edit policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: true,
      membershipType: 'MEMBER',
    });
    grantManageProjects(true);
  });

  it.each([
    ['move_to_list', moveOperation],
    ['update_fields', { type: 'update_fields', updates: { priority: 'high' } }],
  ])(
    'denies %s to a member without manage_projects before writing',
    async (_type, operation) => {
      grantManageProjects(false);
      arrange({
        task_lists: [{ data: targetList(), error: null }],
        tasks: [{ data: [taskRow()], error: null }],
      });

      const { response, body } = await bulk(operation);

      expect(response.status).toBe(403);
      expect(body).toEqual({ error: 'Workspace access denied' });
      expect(rpcWrites()).toEqual([]);
    }
  );

  it('moves tasks for a member with manage_projects', async () => {
    arrange({
      task_lists: [{ data: targetList(), error: null }],
      tasks: [{ data: [taskRow()], error: null }],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TASK]);
    expect(rpcWrites()).toEqual([
      {
        table: 'update_task_fields_with_actor',
        method: 'rpc',
        args: [
          expect.objectContaining({
            p_task_id: TASK,
            p_task_updates: expect.objectContaining({ list_id: TARGET_LIST }),
            p_actor_user_id: USER.id,
          }),
        ],
      },
    ]);
  });

  it('reports a trashed task as not found for move_to_list', async () => {
    arrange({
      task_lists: [{ data: targetList(), error: null }],
      tasks: [
        {
          data: [taskRow(), taskRow(TRASHED_TASK, '2026-11-29T00:00:00Z')],
          error: null,
        },
      ],
    });

    const { response, body } = await bulk(moveOperation, [TASK, TRASHED_TASK]);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TASK]);
    expect(body.failures).toEqual([
      { taskId: TRASHED_TASK, error: 'Task not found' },
    ]);
    expect(
      rpcWrites().map(
        (call) => (call.args[0] as { p_task_id: string }).p_task_id
      )
    ).toEqual([TASK]);
  });

  it('moves across boards with require_active and lets the trigger renumber', async () => {
    arrange({
      task_lists: [
        { data: targetList({ board_id: OTHER_BOARD }), error: null },
      ],
      tasks: [{ data: [taskRow()], error: null }],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TASK]);
    const args = rpcWrites()[0]?.args[0] as Record<string, unknown>;
    expect(args).toMatchObject({
      p_task_id: TASK,
      p_actor_user_id: USER.id,
      p_require_active: true,
      p_task_updates: { list_id: TARGET_LIST },
    });
    expect(args.p_task_updates).not.toHaveProperty('display_number');
  });

  it('retries the move RPC without p_require_active when the schema predates it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    arrange({
      task_lists: [{ data: targetList(), error: null }],
      tasks: [{ data: [taskRow()], error: null }],
      update_task_fields_with_actor: [
        { data: null, error: { code: 'PGRST202' } },
        { data: [{ id: TASK }], error: null },
      ],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TASK]);
    const writes = rpcWrites().map(
      (call) => call.args[0] as Record<string, unknown>
    );
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ p_require_active: true });
    expect(writes[1]).not.toHaveProperty('p_require_active');
    expect(writes[1]).toMatchObject({
      p_task_id: TASK,
      p_actor_user_id: USER.id,
      p_task_updates: { list_id: TARGET_LIST },
    });
    warn.mockRestore();
  });

  it('writes a cross-board move directly when the schema predates the flag', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    arrange({
      task_lists: [
        { data: targetList({ board_id: OTHER_BOARD }), error: null },
      ],
      tasks: [
        { data: [taskRow()], error: null },
        { data: [{ id: TASK }], error: null },
      ],
      update_task_fields_with_actor: [
        { data: null, error: { code: 'PGRST202' } },
      ],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TASK]);
    expect(rpcWrites()).toHaveLength(1);
    const tableCalls = admin.calls.filter((call) => call.table === 'tasks');
    expect(tableCalls).toContainEqual({
      table: 'tasks',
      method: 'update',
      args: [
        {
          list_id: TARGET_LIST,
          closed_at: null,
          completed: false,
          completed_at: null,
          display_number: null,
        },
      ],
    });
    expect(tableCalls).toContainEqual({
      table: 'tasks',
      method: 'eq',
      args: ['list_id', LIST],
    });
    expect(tableCalls).toContainEqual({
      table: 'tasks',
      method: 'is',
      args: ['deleted_at', null],
    });
    warn.mockRestore();
  });

  it('reports a conflict when the task already left the authorized source list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    arrange({
      task_lists: [
        { data: targetList({ board_id: OTHER_BOARD }), error: null },
      ],
      tasks: [
        { data: [taskRow()], error: null },
        { data: [], error: null },
      ],
      update_task_fields_with_actor: [
        { data: null, error: { code: 'PGRST202' } },
      ],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(409);
    expect(body.code).toBe('TASK_MOVE_CONFLICT');
    expect(body.taskMetaById).toEqual({});
    expect(body.succeededTaskIds).toEqual([]);
    expect(body.failures).toEqual([
      { taskId: TASK, error: 'Task changed before the move could be applied' },
    ]);
    expect(admin.calls).toContainEqual({
      table: 'tasks',
      method: 'eq',
      args: ['list_id', LIST],
    });
    expect(rpcWrites()).toHaveLength(1);
    warn.mockRestore();
  });

  it('sends completed false for a task whose completed is null', async () => {
    arrange({
      task_lists: [{ data: targetList(), error: null }],
      tasks: [{ data: [{ ...taskRow(), completed: null }], error: null }],
    });

    await bulk(moveOperation);

    expect(rpcWrites()[0]?.args[0]).toMatchObject({
      p_task_updates: { completed: false },
    });
  });

  it('reports a move that writes no row as not found', async () => {
    arrange({
      task_lists: [{ data: targetList(), error: null }],
      tasks: [{ data: [taskRow()], error: null }],
      update_task_fields_with_actor: [{ data: [], error: null }],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([]);
    expect(body.failures).toEqual([{ taskId: TASK, error: 'Task not found' }]);
  });

  it('still restores a trashed task', async () => {
    arrange({
      tasks: [
        { data: [taskRow(TRASHED_TASK, '2026-11-29T00:00:00Z')], error: null },
      ],
    });

    const { response, body } = await bulk(
      { type: 'update_fields', updates: { deleted: false } },
      [TRASHED_TASK]
    );

    expect(response.status).toBe(200);
    expect(body.succeededTaskIds).toEqual([TRASHED_TASK]);
    expect(rpcWrites()[0]?.args[0]).toMatchObject({
      p_task_id: TRASHED_TASK,
      p_task_updates: { deleted_at: null },
    });
  });

  it.each([
    ['deleted', targetList({ deleted: true })],
    ['archived', targetList({ archived: true })],
  ])('refuses a move into a %s list with 400', async (_flag, list) => {
    arrange({
      task_lists: [{ data: list, error: null }],
      tasks: [{ data: [taskRow()], error: null }],
    });

    const { response, body } = await bulk(moveOperation);

    expect(response.status).toBe(400);
    expect(body).toEqual({ error: 'Target list is archived' });
    expect(rpcWrites()).toEqual([]);
  });

  it('refuses an archived target even when no requested task loads', async () => {
    arrange({
      task_lists: [{ data: targetList({ deleted: true }), error: null }],
      tasks: [{ data: [], error: null }],
    });

    const { response } = await bulk(moveOperation);

    expect(response.status).toBe(400);
    expect(rpcWrites()).toEqual([]);
  });

  describe('edit-share access without manage_projects', () => {
    beforeEach(() => {
      grantManageProjects(false);
    });

    const share = {
      id: '00000000-0000-4000-8000-000000000501',
      board_id: BOARD,
      permission: 'edit',
      workspace_boards: { id: BOARD, ws_id: WS },
    };

    it.each([
      ['adding a label', { type: 'add_label', labelId: LABEL }],
      ['clearing labels', { type: 'clear_labels' }],
      ['clearing projects', { type: 'clear_projects' }],
    ])('refuses %s as a workspace-only resource', async (_case, operation) => {
      arrange({
        tasks: [{ data: [taskRow()], error: null }],
        task_board_shares: [{ data: [share], error: null }],
      });

      const { response, body } = await bulk(operation);

      expect(response.status).toBe(403);
      expect(body).toEqual({
        error: 'Guests cannot update workspace-only task resources',
      });
      expect(rpcWrites()).toEqual([]);
    });

    it('refuses a move off the shared board', async () => {
      arrange({
        task_lists: [
          { data: targetList({ board_id: OTHER_BOARD }), error: null },
        ],
        tasks: [{ data: [taskRow()], error: null }],
        task_board_shares: [{ data: [share], error: null }],
      });

      const { response, body } = await bulk(moveOperation);

      expect(response.status).toBe(403);
      expect(body).toEqual({
        error: 'Guests cannot move tasks outside the shared board',
      });
      expect(rpcWrites()).toEqual([]);
    });

    it('allows a move within the shared board', async () => {
      arrange({
        task_lists: [{ data: targetList(), error: null }],
        tasks: [{ data: [taskRow()], error: null }],
        task_board_shares: [{ data: [share], error: null }],
      });

      const { response } = await bulk(moveOperation);

      expect(response.status).toBe(200);
      expect(rpcWrites()).toHaveLength(1);
    });
  });

  it.each(['2026-02-30', '2026-12-01T24:30:00Z', '0000-01-01'])(
    'rejects the invalid date %s',
    async (value) => {
      arrange({ tasks: [{ data: [taskRow()], error: null }] });

      const { response } = await bulk({
        type: 'update_fields',
        updates: { end_date: value },
      });

      expect(response.status).toBe(400);
      expect(rpcWrites()).toEqual([]);
    }
  );

  it.each([
    '2026-12-01',
    '2026-12-01T23:59:59.999',
    '2026-12-01T16:59:59.999Z',
    '2026-12-01T23:59:59+07:00',
  ])('accepts the client date %s', async (value) => {
    arrange({ tasks: [{ data: [taskRow()], error: null }] });

    const { response } = await bulk({
      type: 'update_fields',
      updates: { end_date: value },
    });

    expect(response.status).toBe(200);
    expect(rpcWrites()[0]?.args[0]).toMatchObject({
      p_task_updates: { end_date: value },
    });
  });
});
