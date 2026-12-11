import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createAdminClient, publishTaskRealtime } = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  publishTaskRealtime: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('../realtime-broadcast', () => ({ publishTaskRealtime }));
vi.mock('../../capacity', () => ({
  loadTaskCapacityWarnings: vi.fn(async () => []),
  parseTaskCapacityViolation: vi.fn(() => null),
}));

import { handleTaskRoutePOST } from '../route';
import { handleTaskDetailRoutePUT } from './route';

const WORKSPACE_ID = '00000000-0000-4000-8000-00000000000a';
const BOARD_ID = '00000000-0000-4000-8000-000000000010';
const SOURCE_LIST_ID = '00000000-0000-4000-8000-000000000011';
const TARGET_LIST_ID = '00000000-0000-4000-8000-000000000012';
const TASK_ID = '00000000-0000-4000-8000-000000000020';
const CREATOR_ID = '00000000-0000-4000-8000-000000000031';
const MEMBER_ID = '00000000-0000-4000-8000-000000000032';
const SHARED_MEMBER_ID = '00000000-0000-4000-8000-000000000033';
const OUTSIDER_ID = '00000000-0000-4000-8000-000000000034';
const CREATED_TASK_ID = '00000000-0000-4000-8000-000000000040';

const drag = { list_id: TARGET_LIST_ID, sort_key: 2_000_000 };

type Row = Record<string, unknown>;

function field(row: Row, column: string): unknown {
  const parts = column.split('.');
  return parts.reduce<unknown>((value, key) => {
    if (value === null || typeof value !== 'object') return undefined;
    return (value as Row)[key];
  }, row);
}

function select(rows: () => Row[]) {
  const filters: ((row: Row) => boolean)[] = [];
  const matching = () =>
    rows().filter((row) => filters.every((test) => test(row)));
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push((row) => field(row, column) === value);
      return query;
    },
    is: (column: string, value: unknown) => query.eq(column, value),
    order: () => query,
    limit: () => query,
    neq: () => query,
    not: () => query,
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(field(row, column)));
      return query;
    },
    maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
    single: async () => {
      const found = matching();
      if (found.length !== 1)
        throw new Error('Expected exactly one fixture row');
      return { data: found[0], error: null };
    },
    then: (resolve: (result: { data: Row[]; error: null }) => unknown) =>
      Promise.resolve({ data: matching(), error: null }).then(resolve),
  };
  return query;
}

function workspaceFixture() {
  const workspace = {
    id: WORKSPACE_ID,
    creator_id: CREATOR_ID,
    personal: false,
    tier: 'PLUS',
  };
  const board = {
    id: BOARD_ID,
    ws_id: WORKSPACE_ID,
    deleted_at: null,
    workspace,
  };
  const lists = [SOURCE_LIST_ID, TARGET_LIST_ID].map((id) => ({
    id,
    board_id: BOARD_ID,
    status: 'active',
    archived: false,
    deleted: false,
    workspace_boards: board,
  }));
  const task = { id: TASK_ID, list_id: SOURCE_LIST_ID, sort_key: 1_000_000 };
  const inserted: Row[] = [];
  const tables: Record<string, () => Row[]> = {
    workspaces: () => [workspace],
    workspace_members: () =>
      [CREATOR_ID, MEMBER_ID, SHARED_MEMBER_ID].map((user_id) => ({
        ws_id: WORKSPACE_ID,
        user_id,
        type: 'MEMBER',
      })),
    workspace_boards: () => [board],
    workspace_default_permissions: () => [
      {
        ws_id: WORKSPACE_ID,
        member_type: 'MEMBER',
        enabled: true,
        permission: 'view_drive',
      },
    ],
    task_board_shares: () => [
      {
        id: 'share',
        board_id: BOARD_ID,
        permission: 'edit',
        shared_with_user_id: SHARED_MEMBER_ID,
        shared_with_email: null,
        workspace_boards: board,
      },
    ],
    task_lists: () => lists,
    task_user_overrides: () => [],
    task_user_scheduling_settings: () => [],
    task_assignees: () => [],
    tasks: () => [
      {
        ...task,
        name: 'Move this task',
        deleted_at: null,
        completed: false,
        completed_at: null,
        closed_at: null,
        task_lists: lists.find((list) => list.id === task.list_id),
      },
    ],
  };
  // The real route reads the task back through from('tasks') after this write.
  const updateTask = vi.fn(
    (args: { p_task_id: string; p_task_updates: typeof drag }) => {
      if (args.p_task_id !== task.id)
        throw new Error('Update addressed the wrong task');
      Object.assign(task, args.p_task_updates);
      return select(() => [task]);
    }
  );

  const client = {
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`Unexpected table: ${table}`);
      if (table !== 'tasks') return select(rows);
      return {
        ...select(rows),
        insert: (row: Row) => {
          const created = {
            ...row,
            id: CREATED_TASK_ID,
            display_number: 2,
            created_at: '2026-12-11T00:00:00.000Z',
            task_lists: {
              id: row.list_id,
              name: 'List',
              workspace_boards: { name: 'Board', ticket_prefix: null },
            },
          };
          inserted.push(created);
          return select(() => [created]);
        },
      };
    },
    schema(schema: string) {
      if (schema !== 'private') throw new Error(`Unexpected schema: ${schema}`);
      return {
        rpc: async (name: string) => {
          if (name !== 'workspace_active_role_permissions') {
            throw new Error(`Unexpected private RPC: ${name}`);
          }
          return { data: [], error: null };
        },
      };
    },
    rpc(name: string, args: Parameters<typeof updateTask>[0]) {
      if (name !== 'update_task_with_relations')
        throw new Error(`Unexpected RPC: ${name}`);
      return updateTask(args);
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id, email: null, email_confirmed_at: null } },
          error: null,
        }),
      },
    },
  };
  return {
    client: client as unknown as TypedSupabaseClient,
    inserted,
    task,
    updateTask,
  };
}

/**
 * The session client a Tasks handler receives when withSessionAuth admits an
 * app-session token through its fallback branch: createClient(request) for a
 * request that carries app-session auth is the anon proxy client, which reads
 * RLS-protected rows as anon, so every read returns no rows and no error.
 */
function anonSessionClient() {
  return {
    from: () => select(() => []),
    rpc: async () => ({ data: null, error: null }),
    schema: () => ({ rpc: async () => ({ data: null, error: null }) }),
  } as unknown as TypedSupabaseClient;
}

function create(userId: string, session: TypedSupabaseClient) {
  return handleTaskRoutePOST(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${WORKSPACE_ID}/tasks`,
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Fixture task', listId: SOURCE_LIST_ID }),
      }
    ),
    { params: Promise.resolve({ wsId: WORKSPACE_ID }) },
    {
      appSession: true,
      supabase: session,
      user: { id: userId } as SupabaseUser,
    }
  );
}

function put(userId: string, session: TypedSupabaseClient) {
  return handleTaskDetailRoutePUT(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${WORKSPACE_ID}/tasks/${TASK_ID}`,
      { method: 'PUT', body: JSON.stringify(drag) }
    ),
    { params: Promise.resolve({ wsId: WORKSPACE_ID, taskId: TASK_ID }) },
    {
      appSession: true,
      supabase: session,
      user: { id: userId } as SupabaseUser,
    }
  );
}

describe.each([
  ['strict app-session (service-role session client)', 'service'],
  ['fallback app-session (anon session client)', 'anon'],
] as const)('task create and drag through %s', (_label, sessionKind) => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('Unexpected network request')))
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function arrange() {
    const fixture = workspaceFixture();
    createAdminClient.mockResolvedValue(fixture.client);
    const session =
      sessionKind === 'service' ? fixture.client : anonSessionClient();
    return { fixture, session };
  }

  it('moves the task for the workspace creator', async () => {
    const { fixture, session } = arrange();

    const response = await put(CREATOR_ID, session);

    expect(response.status).toBe(200);
    expect(fixture.updateTask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        p_actor_user_id: CREATOR_ID,
        p_task_updates: drag,
      })
    );
  });

  it('creates a task for the workspace creator', async () => {
    const { fixture, session } = arrange();

    const response = await create(CREATOR_ID, session);

    expect(response.status).toBe(201);
    expect(fixture.inserted).toHaveLength(1);
  });

  it('refuses a task create from a non-member before any write', async () => {
    const { fixture, session } = arrange();

    const response = await create(OUTSIDER_ID, session);

    expect(response.status).toBe(403);
    expect(fixture.inserted).toEqual([]);
  });

  it.each([
    ['a plain MEMBER', MEMBER_ID],
    ['a non-member', OUTSIDER_ID],
  ])('refuses %s before any write', async (_actor, userId) => {
    const { fixture, session } = arrange();

    const response = await put(userId, session);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Workspace access denied' });
    expect(fixture.updateTask).not.toHaveBeenCalled();
  });
});
