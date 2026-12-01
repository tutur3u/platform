import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  boardAccess: vi.fn(),
  createAdminClient: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  publishTaskRealtime: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('../../board-access', () => ({
  resolveTaskBoardAccess: mocks.boardAccess,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));
vi.mock('../realtime-broadcast', () => ({
  publishTaskRealtime: mocks.publishTaskRealtime,
}));

import { handleTaskDetailRoutePUT } from './route';

const WS_A = '00000000-0000-4000-8000-00000000000a';
const WS_B = '00000000-0000-4000-8000-00000000000b';
const BOARD = '00000000-0000-4000-8000-000000000100';
const OTHER_BOARD = '00000000-0000-4000-8000-000000000200';
const LIST = '00000000-0000-4000-8000-000000000101';
const TARGET_LIST = '00000000-0000-4000-8000-000000000201';
const TASK = '00000000-0000-4000-8000-000000000300';
const USER = { id: '00000000-0000-4000-8000-000000000400' } as SupabaseUser;

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

function taskRow(listId = LIST, boardId = BOARD) {
  return {
    id: TASK,
    name: 'Ship it',
    completed: false,
    completed_at: null,
    closed_at: null,
    deleted_at: null,
    list_id: listId,
    sort_key: 1_000_000,
    created_at: '2026-11-01T00:00:00.000Z',
    task_lists: {
      id: listId,
      name: 'To Do',
      status: 'active',
      board_id: boardId,
      workspace_boards: {
        id: boardId,
        ws_id: WS_A,
        name: 'Board',
        workspace: { personal: false },
      },
    },
    assignees: [],
    labels: [],
    projects: [],
  };
}

function createAdmin(queues: Record<string, Result[]>) {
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
      return chain(name);
    },
  };
  return { calls, client };
}

function put(body: unknown) {
  return handleTaskDetailRoutePUT(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${WS_A}/tasks/${TASK}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
    { params: Promise.resolve({ wsId: WS_A, taskId: TASK }) },
    { supabase: {} as never, user: USER }
  );
}

describe('task detail PUT move authorization', () => {
  let admin: ReturnType<typeof createAdmin>;

  const wrote = () =>
    admin.calls.some(
      (call) =>
        call.method === 'rpc' && call.table === 'update_task_with_relations'
    );

  function arrange(queues: Record<string, Result[]>) {
    admin = createAdmin(queues);
    mocks.createAdminClient.mockResolvedValue(admin.client);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.normalizeWorkspaceId.mockResolvedValue(WS_A);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.boardAccess.mockResolvedValue({
      access: { mode: 'member', permission: 'edit' },
      wsId: WS_A,
    });
  });

  it('moves a member task to another board in the same workspace', async () => {
    arrange({
      tasks: [
        { data: taskRow(), error: null },
        { data: taskRow(TARGET_LIST, OTHER_BOARD), error: null },
      ],
      task_lists: [
        {
          data: { id: TARGET_LIST, board_id: OTHER_BOARD, status: 'active' },
          error: null,
        },
      ],
      update_task_with_relations: [
        { data: { id: TASK, list_id: TARGET_LIST }, error: null },
      ],
    });

    const response = await put({ list_id: TARGET_LIST, sort_key: 5 });

    expect(response.status).toBe(200);
    const write = admin.calls.find(
      (call) => call.table === 'update_task_with_relations'
    );
    expect(write?.args[0]).toMatchObject({
      p_task_id: TASK,
      p_task_updates: { list_id: TARGET_LIST, sort_key: 5 },
      p_actor_user_id: USER.id,
      p_require_active: true,
    });
  });

  it('retries the RPC without p_require_active for a same-board list change on the legacy schema', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    arrange({
      tasks: [
        { data: taskRow(), error: null },
        { data: taskRow(TARGET_LIST, BOARD), error: null },
      ],
      task_lists: [
        {
          data: { id: TARGET_LIST, board_id: BOARD, status: 'active' },
          error: null,
        },
      ],
      update_task_with_relations: [
        { data: null, error: { code: 'PGRST202' } },
        { data: { id: TASK, list_id: TARGET_LIST }, error: null },
      ],
    });

    const response = await put({ list_id: TARGET_LIST });

    expect(response.status).toBe(200);
    const writes = admin.calls.filter(
      (call) => call.table === 'update_task_with_relations'
    );
    expect(writes.map((call) => call.args[0])).toEqual([
      expect.objectContaining({ p_require_active: true }),
      expect.not.objectContaining({ p_require_active: expect.anything() }),
    ]);
    expect(writes[1]?.args[0]).toMatchObject({
      p_task_id: TASK,
      p_actor_user_id: USER.id,
      p_task_updates: { list_id: TARGET_LIST },
    });
    warn.mockRestore();
  });

  it('returns a retryable error without writing when a cross-board PUT hits the legacy schema', async () => {
    arrange({
      tasks: [{ data: taskRow(), error: null }],
      task_lists: [
        {
          data: { id: TARGET_LIST, board_id: OTHER_BOARD, status: 'active' },
          error: null,
        },
      ],
      update_task_with_relations: [{ data: null, error: { code: 'PGRST202' } }],
    });

    const response = await put({
      list_id: TARGET_LIST,
      name: 'Rename and move',
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(await response.json()).toMatchObject({
      code: 'TASK_MOVE_SCHEMA_NOT_READY',
    });
    const writes = admin.calls.filter(
      (call) => call.method === 'rpc' || call.method === 'update'
    );
    expect(writes).toEqual([
      {
        table: 'update_task_with_relations',
        method: 'rpc',
        args: [expect.objectContaining({ p_require_active: true })],
      },
    ]);
    expect(mocks.publishTaskRealtime).not.toHaveBeenCalled();
  });

  it.each([
    ['a field edit', { name: 'Renamed' }],
    ['a body naming the current list', { list_id: LIST, sort_key: 5 }],
    ['a restore', { deleted: false }],
  ])('leaves trashed-task edits allowed for %s', async (_case, body) => {
    arrange({
      tasks: [
        { data: taskRow(), error: null },
        { data: taskRow(), error: null },
      ],
      update_task_with_relations: [
        { data: { id: TASK, list_id: LIST }, error: null },
      ],
    });

    const response = await put(body);

    expect(response.status).toBe(200);
    const write = admin.calls.find(
      (call) => call.table === 'update_task_with_relations'
    );
    expect(write?.args[0]).not.toHaveProperty('p_require_active');
  });

  it('refuses a target list outside the route workspace without writing', async () => {
    arrange({
      tasks: [{ data: taskRow(), error: null }],
      task_lists: [{ data: null, error: null }],
    });

    const response = await put({ list_id: TARGET_LIST });

    expect(response.status).toBe(404);
    expect(admin.calls).toContainEqual({
      table: 'task_lists',
      method: 'eq',
      args: ['workspace_boards.ws_id', WS_A],
    });
    expect(wrote()).toBe(false);
    expect(mocks.publishTaskRealtime).not.toHaveBeenCalled();
  });

  it('keeps a board guest from moving a task onto a board that was not shared', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: false });
    mocks.boardAccess.mockResolvedValue({
      access: { mode: 'guest', permission: 'edit' },
      wsId: WS_A,
    });
    arrange({
      tasks: [{ data: taskRow(), error: null }],
      task_lists: [
        {
          data: { id: TARGET_LIST, board_id: OTHER_BOARD, status: 'active' },
          error: null,
        },
      ],
    });

    const response = await put({ list_id: TARGET_LIST });

    expect(response.status).toBe(403);
    expect(wrote()).toBe(false);
  });

  it('hides a task whose board resolves to another workspace from the route workspace', async () => {
    mocks.boardAccess.mockResolvedValue({
      access: { mode: 'member', permission: 'edit' },
      wsId: WS_B,
    });
    arrange({ tasks: [{ data: taskRow(), error: null }] });

    const response = await put({ name: 'Renamed across workspaces' });

    expect(response.status).toBe(404);
    expect(mocks.boardAccess).toHaveBeenCalledWith(
      expect.objectContaining({ boardId: BOARD, requiredPermission: 'edit' })
    );
    expect(wrote()).toBe(false);
  });
});
