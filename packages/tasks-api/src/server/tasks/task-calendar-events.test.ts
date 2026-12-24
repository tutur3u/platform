import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../board-access', () => ({
  resolveTaskBoardAccess: vi.fn(async ({ wsId }: { wsId: string }) => ({
    access: { mode: 'member', permission: 'edit' },
    wsId,
  })),
}));
vi.mock('../capacity', () => ({
  loadTaskCapacityWarnings: vi.fn(async () => []),
  parseTaskCapacityViolation: vi.fn(() => null),
}));
vi.mock('./realtime-broadcast', () => ({ publishTaskRealtime: vi.fn() }));

import { handleTaskBulkRoutePOST } from './bulk/route';
import {
  handleTaskDetailRouteDELETE,
  handleTaskDetailRoutePUT,
} from './taskId/route';

const TASK = '00000000-0000-4000-8000-000000000300';
const LIST = '00000000-0000-4000-8000-000000000101';
const BOARD = '00000000-0000-4000-8000-000000000100';
const DONE_LIST = '00000000-0000-4000-8000-000000000102';
const TASK_WS = '00000000-0000-4000-8000-00000000000a';
const OTHER_TEAM = '00000000-0000-4000-8000-00000000000b';
const PLANNER_WS = '00000000-0000-4000-8000-00000000000c';
const COLLEAGUE_WS = '00000000-0000-4000-8000-00000000000d';
const PLANNER = '00000000-0000-4000-8000-000000000401';
const COLLEAGUE = '00000000-0000-4000-8000-000000000402';

type Row = Record<string, unknown>;

const readPath = (row: Row, path: string) =>
  path
    .split('.')
    .reduce<unknown>((value, key) => (value as Row | null)?.[key], row);

/** In-memory service-role client: no row rules, only the filters it is given. */
function createStore(tables: Record<string, Row[]>, failing: string[] = []) {
  const rowsOf = (name: string) => {
    const rows = tables[name] ?? [];
    if (name !== 'task_calendar_events') return rows;
    return rows.map((link) => ({
      ...link,
      workspace_calendar_events:
        tables.workspace_calendar_events?.find(
          (event) => event.id === link.event_id
        ) ?? null,
    }));
  };

  function from(name: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let action: 'delete' | 'select' | 'update' = 'select';
    let changes: Row = {};

    const run = () => {
      if (failing.includes(name) || failing.includes(`${name}:${action}`)) {
        return { data: null, error: { code: '57014', message: 'timeout' } };
      }
      const kept: Row[] = [];
      const hits: Row[] = [];
      rowsOf(name).forEach((row, index) => {
        const stored = tables[name]?.[index] as Row;
        const hit = filters.every((matches) => matches(row));
        if (hit && action === 'update') Object.assign(stored, changes);
        if (hit) hits.push(row);
        else kept.push(stored);
      });
      if (action === 'delete') tables[name] = kept;
      return { data: hits, error: null };
    };
    const first = async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    };

    const query = {
      delete: () => {
        action = 'delete';
        return query;
      },
      eq: (path: string, value: unknown) => {
        filters.push((row) => readPath(row, path) === value);
        return query;
      },
      in: (path: string, values: unknown[]) => {
        filters.push((row) => values.includes(readPath(row, path)));
        return query;
      },
      maybeSingle: first,
      select: () => query,
      single: first,
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
      update: (row: Row) => {
        action = 'update';
        changes = row;
        return query;
      },
    };
    return query;
  }

  const rpc = () => {
    const row = { id: TASK, list_id: LIST };
    return Object.assign(Promise.resolve({ data: [row], error: null }), {
      maybeSingle: async () => ({ data: row, error: null }),
    });
  };

  return { client: { from, rpc }, tables };
}

const event = (id: string, wsId: string, overrides: Row = {}) => ({
  id,
  ws_id: wsId,
  title: `Title of ${id}`,
  start_at: '2026-06-15T12:00:00.000Z',
  end_at: '2026-06-15T13:00:00.000Z',
  task_id: null,
  ...overrides,
});

function arrange({
  deletedAt = null,
  events,
  failing,
}: {
  deletedAt?: string | null;
  events: ReturnType<typeof event>[];
  failing?: string[];
}) {
  const store = createStore(
    {
      task_calendar_events: events
        .filter(({ task_id }) => !task_id)
        .map(({ id }) => ({ event_id: id, task_id: TASK })),
      task_lists: [
        {
          id: DONE_LIST,
          archived: false,
          board_id: BOARD,
          deleted: false,
          status: 'done',
          workspace_boards: { ws_id: TASK_WS },
        },
      ],
      task_user_scheduling_settings: [{ task_id: TASK, user_id: PLANNER }],
      tasks: [
        {
          id: TASK,
          assignees: [],
          closed_at: null,
          completed: false,
          completed_at: null,
          deleted_at: deletedAt,
          labels: [],
          list_id: LIST,
          name: 'Ship it',
          projects: [],
          task_lists: {
            id: LIST,
            board_id: BOARD,
            name: 'To Do',
            status: 'active',
            workspace_boards: { id: BOARD, name: 'Board', ws_id: TASK_WS },
          },
        },
      ],
      workspace_calendar_events: events,
      workspaces: [
        { id: TASK_WS, creator_id: PLANNER, personal: false },
        { id: OTHER_TEAM, creator_id: PLANNER, personal: false },
        { id: PLANNER_WS, creator_id: PLANNER, personal: true },
        { id: COLLEAGUE_WS, creator_id: COLLEAGUE, personal: true },
      ],
    },
    failing
  );
  mocks.createAdminClient.mockResolvedValue(store.client);
  return store;
}

const auth = {
  supabase: {} as TypedSupabaseClient,
  user: { id: PLANNER } as SupabaseUser,
};
const taskContext = {
  params: Promise.resolve({ taskId: TASK, wsId: TASK_WS }),
};
const request = (method: string, body?: unknown) =>
  new NextRequest('http://localhost/api/v1/tasks', {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const put = (body: unknown) =>
  handleTaskDetailRoutePUT(request('PUT', body), taskContext, auth);

const flows = {
  'bulk move to trash': () =>
    handleTaskBulkRoutePOST(
      request('POST', {
        operation: { type: 'update_fields', updates: { deleted: true } },
        taskIds: [TASK],
      }),
      { params: Promise.resolve({ wsId: TASK_WS }) },
      auth
    ),
  completion: () => put({ completed: true }),
  'move to trash': () => put({ deleted: true }),
  'permanent deletion': () =>
    handleTaskDetailRouteDELETE(request('DELETE'), taskContext, auth),
};
type Flow = keyof typeof flows;

const ids = (
  store: ReturnType<typeof createStore>,
  table: string,
  key = 'id'
) => (store.tables[table] ?? []).map((row) => row[key]);

/** One linked event and one that names the task, in each kind of workspace. */
const inEveryWorkspace = (overrides: Row = {}) =>
  [
    ['team', TASK_WS],
    ['planner', PLANNER_WS],
    ['colleague', COLLEAGUE_WS],
    ['other-team', OTHER_TEAM],
  ].flatMap(([id, wsId]) => [
    event(`${id}-linked`, `${wsId}`, overrides),
    event(`${id}-named`, `${wsId}`, { ...overrides, task_id: TASK }),
  ]);
const ELSEWHERE = [
  'colleague-linked',
  'colleague-named',
  'other-team-linked',
  'other-team-named',
];

describe('calendar events of a task', () => {
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-06-15T10:00:00.000Z'),
      toFake: ['Date'],
    });
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const expectOneCodeInTheLog = () => {
    expect(logged).toHaveBeenCalledWith(expect.any(String), {
      code: '57014',
      taskId: TASK,
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Title of');
  };

  describe.each(Object.keys(flows) as Flow[])('%s', (flow) => {
    const completes = flow === 'completion';
    const deletedAt =
      flow === 'permanent deletion' ? '2026-06-14T00:00:00.000Z' : null;

    it('removes the planned events and keeps every other event', async () => {
      const store = arrange({ deletedAt, events: inEveryWorkspace() });

      expect((await flows[flow]()).status).toBe(200);
      expect(ids(store, 'workspace_calendar_events')).toEqual(ELSEWHERE);
      expect(ids(store, 'task_calendar_events', 'event_id')).toEqual(
        completes ? ['colleague-linked', 'other-team-linked'] : []
      );
      expect(ids(store, 'task_user_scheduling_settings', 'user_id')).toEqual(
        completes ? [PLANNER] : []
      );
      expect(logged).not.toHaveBeenCalled();
    });

    it.each(['workspaces', 'task_user_scheduling_settings:select'])(
      'keeps events and links when %s cannot be read',
      async (table) => {
        const store = arrange({
          deletedAt,
          events: inEveryWorkspace(),
          failing: [table],
        });

        expect((await flows[flow]()).status).toBe(200);
        expect(ids(store, 'workspace_calendar_events')).toEqual([
          'planner-linked',
          'planner-named',
          ...ELSEWHERE,
        ]);
        expect(ids(store, 'task_calendar_events', 'event_id')).toEqual([
          'planner-linked',
          'colleague-linked',
          'other-team-linked',
        ]);
        expectOneCodeInTheLog();
      }
    );

    it('keeps the links when they cannot be read', async () => {
      const store = arrange({
        deletedAt,
        events: inEveryWorkspace(),
        failing: ['task_calendar_events:select'],
      });

      expect((await flows[flow]()).status).toBe(200);
      expect(ids(store, 'workspace_calendar_events')).toEqual([
        'team-linked',
        'planner-linked',
        ...ELSEWHERE,
      ]);
      expect(ids(store, 'task_calendar_events')).toHaveLength(4);
      expectOneCodeInTheLog();
    });

    it('still finds linked events when the others cannot be read', async () => {
      const store = arrange({
        deletedAt,
        events: inEveryWorkspace(),
        failing: ['workspace_calendar_events:select'],
      });

      expect((await flows[flow]()).status).toBe(200);
      expect(ids(store, 'workspace_calendar_events')).toEqual([
        'team-named',
        'planner-named',
        ...ELSEWHERE,
      ]);
      expect(ids(store, 'task_calendar_events', 'event_id')).toEqual([
        'colleague-linked',
        'other-team-linked',
      ]);
      expectOneCodeInTheLog();
    });

    it('keeps the links when the events cannot be deleted', async () => {
      const store = arrange({
        deletedAt,
        events: inEveryWorkspace(),
        failing: ['workspace_calendar_events:delete'],
      });

      expect((await flows[flow]()).status).toBe(200);
      expect(ids(store, 'workspace_calendar_events')).toHaveLength(8);
      expect(ids(store, 'task_calendar_events')).toHaveLength(4);
      expectOneCodeInTheLog();
    });
  });

  it.each(['bulk move to trash', 'move to trash'] as const)(
    '%s keeps the settings for another try when a lookup fails',
    async (flow) => {
      const store = arrange({
        events: inEveryWorkspace(),
        failing: ['workspaces'],
      });

      expect((await flows[flow]()).status).toBe(200);
      expect(ids(store, 'task_user_scheduling_settings', 'user_id')).toEqual([
        PLANNER,
      ]);
    }
  );

  it('ends only planned events that are running at completion', async () => {
    const running = {
      end_at: '2026-06-15T11:00:00.000Z',
      start_at: '2026-06-15T09:00:00.000Z',
    };
    const store = arrange({ events: inEveryWorkspace(running) });

    expect((await flows.completion()).status).toBe(200);
    const now = '2026-06-15T10:00:00.000Z';
    expect(
      store.tables.workspace_calendar_events?.map(({ end_at, id, locked }) => [
        id,
        end_at,
        locked,
      ])
    ).toEqual([
      ...['team-linked', 'team-named', 'planner-linked', 'planner-named'].map(
        (id) => [id, now, true]
      ),
      ...ELSEWHERE.map((id) => [id, running.end_at, undefined]),
    ]);
    // Four events of one hour up to now count as done.
    expect(store.tables.task_user_scheduling_settings).toEqual([
      expect.objectContaining({ total_duration: 4 }),
    ]);
  });

  it('changes no event when tasks are completed in bulk', async () => {
    const store = arrange({ events: inEveryWorkspace() });
    const before = structuredClone(store.tables.workspace_calendar_events);

    const response = await handleTaskBulkRoutePOST(
      request('POST', {
        operation: { listId: DONE_LIST, type: 'move_to_list' },
        taskIds: [TASK],
      }),
      { params: Promise.resolve({ wsId: TASK_WS }) },
      auth
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ successCount: 1 });
    expect(store.tables.workspace_calendar_events).toEqual(before);
    expect(ids(store, 'task_calendar_events')).toHaveLength(4);
  });
});
