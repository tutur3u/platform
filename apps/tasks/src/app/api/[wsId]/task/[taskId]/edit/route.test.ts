import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const TASK_A = '11111111-1111-4111-8111-111111111111';
const TASK_B = '22222222-2222-4222-8222-222222222222';

type Row = Record<string, any>;
type Filter = { col: string; val: unknown };
type Write = { table: string; action: 'update' | 'upsert'; row: Row };

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as Write[],
  reads: [] as Array<{ table: string; filters: Filter[] }>,
  // Drops the workspace bind from queries, as if a filter were lost upstream.
  ignoreBind: false,
  // Moves the edited task to another workspace when it is updated.
  moveOnUpdateTo: null as string | null,
}));

const BIND = 'task_lists.workspace_boards.ws_id';

function readPath(row: Row, col: string) {
  return col.split('.').reduce<any>((value, key) => value?.[key], row);
}

// Service-role stand-in: no RLS, so only the route's own filters scope reads.
function serviceRoleClient() {
  return {
    from(table: string) {
      const filters: Filter[] = [];
      let update: Row | null = null;
      const rows = () =>
        (state.tables[table] ?? []).filter((row) =>
          filters.every((filter) => readPath(row, filter.col) === filter.val)
        );
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          if (state.ignoreBind && col === BIND) return builder;
          filters.push({ col, val });
          return builder;
        },
        update: (row: Row) => {
          update = row;
          return builder;
        },
        upsert: async (row: Row) => {
          state.writes.push({ table, action: 'upsert', row });
          return { error: null };
        },
        maybeSingle: async () => {
          state.reads.push({ table, filters });
          return { data: rows()[0] ?? null, error: null };
        },
        then: (resolve: (value: unknown) => unknown) => {
          for (const row of rows()) {
            Object.assign(row, update);
            if (state.moveOnUpdateTo) {
              row.task_lists = {
                workspace_boards: { ws_id: state.moveOnUpdateTo },
              };
            }
            state.writes.push({ table, action: 'update', row });
          }
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return builder;
    },
  };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(async () => serviceRoleClient()),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => ({
    user: { id: USER_ID },
    supabase: serviceRoleClient(),
  })),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(async ({ wsId }: { wsId: string }) =>
    wsId === WS_A ? { ok: true } : { ok: false }
  ),
}));

function task(id: string, wsId: string) {
  return {
    id,
    name: `Task ${id.slice(0, 4)}`,
    creator_id: USER_ID,
    priority: 'normal',
    task_lists: { workspace_boards: { ws_id: wsId } },
  };
}

async function patch(wsId: string, taskId: string, body: Row) {
  const { PATCH } = await import('@/app/api/[wsId]/task/[taskId]/edit/route');
  return PATCH(
    new Request(`http://localhost/api/${wsId}/task/${taskId}/edit`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId, taskId }) }
  );
}

describe('task edit route workspace bind', () => {
  beforeEach(() => {
    state.tables = {
      tasks: [task(TASK_A, WS_A), task(TASK_B, WS_B)],
      task_assignees: [],
    };
    state.writes = [];
    state.reads = [];
    state.ignoreBind = false;
    state.moveOnUpdateTo = null;
  });

  it('returns 404 for a task from another workspace and writes nothing', async () => {
    const response = await patch(WS_A, TASK_B, {
      priority: 'high',
      total_duration: 2,
    });

    expect(response.status).toBe(404);
    expect(state.writes).toEqual([]);
    expect(state.tables.tasks?.[1]?.priority).toBe('normal');
  });

  it('binds the task read and the response read to the workspace', async () => {
    await patch(WS_A, TASK_A, { priority: 'high' });

    const taskReads = state.reads.filter((read) => read.table === 'tasks');
    expect(taskReads).toHaveLength(2);
    for (const read of taskReads) {
      expect(read.filters).toContainEqual({ col: BIND, val: WS_A });
    }
  });

  it('still edits a task in the verified workspace', async () => {
    const response = await patch(WS_A, TASK_A, {
      priority: 'high',
      total_duration: 2,
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ id: TASK_A, priority: 'high' });
    expect(body).not.toHaveProperty('task_lists');
    expect(state.writes).toEqual([
      expect.objectContaining({ table: 'tasks', action: 'update' }),
      {
        table: 'task_user_scheduling_settings',
        action: 'upsert',
        row: { task_id: TASK_A, user_id: USER_ID, total_duration: 2 },
      },
    ]);
  });

  it('refuses a workspace the caller is not a member of', async () => {
    const response = await patch(WS_B, TASK_B, { priority: 'high' });

    expect(response.status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it('rejects a foreign task even when the query bind is lost', async () => {
    state.ignoreBind = true;
    const response = await patch(WS_A, TASK_B, { priority: 'high' });

    expect(response.status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it('never returns a task that left the workspace during the edit', async () => {
    state.ignoreBind = true;
    state.moveOnUpdateTo = WS_B;
    const response = await patch(WS_A, TASK_A, { priority: 'high' });

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain(TASK_A);
  });
});
