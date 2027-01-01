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

import { handleTaskDetailRoutePUT } from './route';

const WS = '00000000-0000-4000-8000-00000000000a';
const BOARD = '00000000-0000-4000-8000-000000000100';
const LIST = '00000000-0000-4000-8000-000000000101';
const TARGET_LIST = '00000000-0000-4000-8000-000000000102';
const TASK = '00000000-0000-4000-8000-000000000300';
const USER = { id: '00000000-0000-4000-8000-000000000400' } as SupabaseUser;
const TRASHED_AT = '2026-11-29T00:00:00.000Z';

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

function taskRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TASK,
    name: 'Ship it',
    completed: false,
    completed_at: null,
    closed_at: null,
    deleted_at: null,
    list_id: LIST,
    sort_key: 1_000_000,
    created_at: '2026-11-01T00:00:00.000Z',
    task_lists: {
      id: LIST,
      name: 'To Do',
      status: 'active',
      board_id: BOARD,
      workspace_boards: {
        id: BOARD,
        ws_id: WS,
        name: 'Board',
        workspace: { personal: false },
      },
    },
    assignees: [],
    labels: [],
    projects: [],
    ...overrides,
  };
}

const targetList = (overrides: Record<string, unknown> = {}) => ({
  id: TARGET_LIST,
  board_id: BOARD,
  status: 'active',
  archived: false,
  deleted: false,
  ...overrides,
});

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

let admin: ReturnType<typeof createAdmin>;

function arrange({
  task = taskRow(),
  list,
  updatedListId = LIST,
}: {
  task?: Record<string, unknown>;
  list?: Record<string, unknown>;
  updatedListId?: string;
}) {
  admin = createAdmin({
    tasks: [
      { data: task, error: null },
      { data: { ...task, list_id: updatedListId }, error: null },
    ],
    workspace_boards: [{ data: { id: BOARD, ws_id: WS }, error: null }],
    ...(list ? { task_lists: [{ data: list, error: null }] } : {}),
    update_task_with_relations: [
      { data: { id: TASK, list_id: updatedListId }, error: null },
    ],
  });
  mocks.createAdminClient.mockResolvedValue(admin.client);
}

const writes = () =>
  admin.calls.filter(
    (call) =>
      call.method === 'rpc' && call.table === 'update_task_with_relations'
  );

function grantManageProjects(granted: boolean) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      granted && permission === 'manage_projects',
  });
}

function put(body: unknown) {
  return handleTaskDetailRoutePUT(
    new NextRequest(`http://localhost/api/v1/workspaces/${WS}/tasks/${TASK}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: WS, taskId: TASK }) },
    { supabase: {} as never, user: USER }
  );
}

describe('task PUT edit policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: true,
      membershipType: 'MEMBER',
    });
    grantManageProjects(true);
  });

  it('denies a member without manage_projects before writing', async () => {
    grantManageProjects(false);
    arrange({});

    const response = await put({ name: 'Renamed' });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'Workspace access denied',
    });
    expect(writes()).toEqual([]);
  });

  it('reports a failed permission lookup on a drag as a coded 500 before writing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getPermissions.mockResolvedValue(null);
    arrange({ list: targetList() });

    const response = await put({ list_id: TARGET_LIST, sort_key: 2_000_000 });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to verify workspace permissions',
      code: 'TASK_BOARD_PERMISSION_LOOKUP_FAILED',
    });
    expect(writes()).toEqual([]);
  });

  it('lets a member with manage_projects update the task', async () => {
    arrange({});

    const response = await put({ name: 'Renamed' });

    expect(response.status).toBe(200);
    expect(writes()).toHaveLength(1);
  });

  it.each([5, 0, null])('stores the estimate %s', async (points) => {
    arrange({});

    const response = await put({ estimation_points: points });

    expect(response.status).toBe(200);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.args[0]).toMatchObject({
      p_task_id: TASK,
      p_task_updates: { estimation_points: points },
    });
  });

  it("does not change the estimate of another workspace's task", async () => {
    arrange({
      task: taskRow({
        task_lists: {
          ...taskRow().task_lists,
          workspace_boards: {
            ...taskRow().task_lists.workspace_boards,
            ws_id: '00000000-0000-4000-8000-00000000000b',
          },
        },
      }),
    });

    const response = await put({ estimation_points: 5 });

    expect(response.status).toBe(404);
    expect(writes()).toEqual([]);
  });

  it('returns 404 when moving a trashed task to another list', async () => {
    arrange({ task: taskRow({ deleted_at: TRASHED_AT }), list: targetList() });

    const response = await put({ list_id: TARGET_LIST });

    expect(response.status).toBe(404);
    expect(writes()).toEqual([]);
  });

  it('still restores a trashed task', async () => {
    arrange({ task: taskRow({ deleted_at: TRASHED_AT }) });

    const response = await put({ deleted: false });

    expect(response.status).toBe(200);
    expect(writes()[0]?.args[0]).toMatchObject({
      p_task_updates: { deleted_at: null },
    });
  });

  it('keeps editing a trashed task that resends its current list', async () => {
    arrange({ task: taskRow({ deleted_at: TRASHED_AT }) });

    const response = await put({ name: 'Renamed', list_id: LIST });

    expect(response.status).toBe(200);
    expect(writes()).toHaveLength(1);
  });

  it.each([
    ['deleted', targetList({ deleted: true })],
    ['archived', targetList({ archived: true })],
  ])('refuses a move into a %s list with 400', async (_flag, list) => {
    arrange({ list });

    const response = await put({ list_id: TARGET_LIST });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Target list is archived',
    });
    expect(writes()).toEqual([]);
  });

  it.each([
    ['start_date', '2026-02-30'],
    ['end_date', 'next friday'],
    ['end_date', '0000-01-01'],
  ])('rejects an invalid %s with 400', async (field, value) => {
    arrange({});

    const response = await put({ [field]: value });

    expect(response.status).toBe(400);
    expect(writes()).toEqual([]);
  });

  it.each([
    '2026-12-01',
    '2026-12-01T10:00:00',
    '2026-12-01T03:00:00.000Z',
    '2026-12-01T10:00:00+07:00',
  ])('accepts the client date %s', async (value) => {
    arrange({});

    const response = await put({ start_date: value, end_date: value });

    expect(response.status).toBe(200);
    expect(writes()[0]?.args[0]).toMatchObject({
      p_task_updates: { start_date: value, end_date: value },
    });
  });
});
