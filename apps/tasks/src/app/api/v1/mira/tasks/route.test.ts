import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTaskListAccessClient,
  createWorkspaceAccessClient,
  type StoredTaskList,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const VICTIM_ID = '44444444-4444-4444-8444-444444444444';
const WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const VICTIM_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_TEAM_WS_ID = '77777777-7777-4777-8777-777777777777';
const MISSING_WS_ID = '88888888-8888-4888-8888-888888888888';

// The caller is a guest in WS_ID and holds a legacy member row in the
// victim's personal workspace, which must not grant access.
const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: WS_ID, personal: false, creator_id: VICTIM_ID },
    { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: VICTIM_PERSONAL_WS_ID, personal: true, creator_id: VICTIM_ID },
    { id: OTHER_TEAM_WS_ID, personal: false, creator_id: VICTIM_ID },
  ],
  members: [
    { ws_id: WS_ID, user_id: USER_ID },
    { ws_id: VICTIM_PERSONAL_WS_ID, user_id: USER_ID },
    { ws_id: OTHER_TEAM_WS_ID, user_id: VICTIM_ID },
  ],
};

const taskList = (id: string, wsId: string): StoredTaskList => ({
  id,
  name: `List ${id}`,
  status: 'active',
  board: { id: `board-${id}`, name: `Board ${id}`, ws_id: wsId },
});

// One list per workspace, named after how the caller relates to it.
const LISTS = [
  taskList('own', OWN_PERSONAL_WS_ID),
  taskList('guest', WS_ID),
  taskList('former', OTHER_TEAM_WS_ID),
  taskList('other-personal', VICTIM_PERSONAL_WS_ID),
];

const rpcTask = (listId: string) => ({
  task_id: `task-${listId}`,
  task_name: `Task ${listId}`,
  task_description: null,
  task_priority: 'normal',
  task_end_date: null,
  task_list_id: listId,
  task_completed_at: null,
  task_closed_at: null,
  task_deleted_at: null,
  task_created_at: '2026-12-01T00:00:00.000Z',
});

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const statsMaybeSingle = vi.fn();
  const supabase = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'mira_daily_stats') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({ maybeSingle: statsMaybeSingle })),
            })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return {
    admin: null as unknown,
    resolveAuthenticatedSessionUser: vi.fn(),
    rpc,
    statsMaybeSingle,
    supabase,
  };
});

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(() => Promise.resolve()),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
  createClient: vi.fn(() => Promise.resolve(mocks.supabase)),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

async function readMiraTasks(wsId = WS_ID) {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/mira/tasks?wsId=${wsId}&isPersonal=false`
    )
  );
}

describe('GET /api/v1/mira/tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: USER_ID },
      supabase: mocks.supabase,
    });
    mocks.statsMaybeSingle.mockResolvedValue({
      data: { tasks_completed: 2 },
      error: null,
    });
    mocks.admin = createWorkspaceAccessClient(STORE);
  });

  it('returns categorized tasks for an accessible workspace', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await readMiraTasks();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      overdue: [],
      today: [],
      upcoming: [],
      stats: { total: 0, completed_today: 2 },
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_user_accessible_tasks',
      expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
    );
  });

  it('maps a workspace access denial to a generic 403', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Workspace access denied' },
    });

    const response = await readMiraTasks();
    const body = await response.text();

    expect(response.status).toBe(403);
    expect(JSON.parse(body)).toEqual({ error: 'Forbidden' });
    expect(body).not.toContain('Workspace access denied');
  });

  it('keeps other RPC failures as 500', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'internal failure' },
    });

    const response = await readMiraTasks();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to fetch tasks',
    });
  });

  // An app-session caller's context client is a service-role client, so the
  // RPC applies no workspace check and the route must refuse the scope itself.
  describe('app-session workspace scope', () => {
    beforeEach(() => {
      mocks.rpc.mockResolvedValue({ data: [], error: null });
    });

    it.each([
      ['their own personal workspace', OWN_PERSONAL_WS_ID],
      ['a workspace where they are a guest member', WS_ID],
    ])('reads %s', async (_label, wsId) => {
      const response = await readMiraTasks(wsId);

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_user_accessible_tasks',
        expect.objectContaining({ p_user_id: USER_ID, p_ws_id: wsId })
      );
    });

    it.each([
      [
        "another user's personal workspace despite a legacy member row",
        VICTIM_PERSONAL_WS_ID,
      ],
      ["another member's workspace they do not belong to", OTHER_TEAM_WS_ID],
      ['a workspace that does not exist', MISSING_WS_ID],
      ['a workspace id that is not a uuid', 'not-a-workspace'],
    ])('refuses %s with a generic 403', async (_label, wsId) => {
      const response = await readMiraTasks(wsId);

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('answers 500 without reading tasks when the scope lookup fails', async () => {
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        failOn: 'workspace_members',
      });

      const response = await readMiraTasks(WS_ID);

      expect(response.status).toBe(500);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
  });

  // The personal list spans workspaces and follows the caller's current
  // memberships.
  describe('personal scope', () => {
    async function readPersonalTasks() {
      const { GET } = await import('./route');
      return GET(
        new Request('http://localhost/api/v1/mira/tasks?isPersonal=true')
      );
    }

    beforeEach(() => {
      mocks.admin = createTaskListAccessClient(STORE, LISTS);
      mocks.rpc.mockResolvedValue({
        data: LISTS.map((list) => rpcTask(list.id)),
        error: null,
      });
    });

    it('returns the tasks of workspaces the caller belongs to now', async () => {
      const response = await readPersonalTasks();

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.upcoming.map((task: { id: string }) => task.id)).toEqual([
        'task-own',
        'task-guest',
      ]);
      expect(body.stats.total).toBe(2);
      expect(body.upcoming[1]).toMatchObject({
        list_name: 'List guest',
        board_name: 'Board guest',
        ws_id: WS_ID,
      });
    });

    it('applies the same rule to an explicit personal workspace', async () => {
      const response = await readMiraTasks(OWN_PERSONAL_WS_ID);
      const body = await response.json();

      expect(body.upcoming.map((task: { id: string }) => task.id)).toEqual([
        'task-own',
        'task-guest',
      ]);
    });

    it.each(['view', 'edit'] as const)(
      'adds the tasks of a board shared with %s permission',
      async (permission) => {
        mocks.admin = createTaskListAccessClient(
          {
            ...STORE,
            shares: [
              {
                board_id: 'board-former',
                permission,
                shared_with_user_id: USER_ID,
              },
              {
                board_id: 'board-other-personal',
                permission,
                shared_with_user_id: VICTIM_ID,
              },
            ],
          },
          LISTS
        );

        const body = await (await readPersonalTasks()).json();

        expect(body.upcoming.map((task: { id: string }) => task.id)).toEqual([
          'task-own',
          'task-guest',
          'task-former',
        ]);
      }
    );

    it('answers 500 when a membership lookup fails', async () => {
      mocks.admin = createTaskListAccessClient(
        { ...STORE, failOn: 'workspace_members' },
        LISTS
      );

      expect((await readPersonalTasks()).status).toBe(500);
    });

    it('answers 500 when the list lookup fails', async () => {
      mocks.admin = createTaskListAccessClient(STORE, LISTS, {
        message: 'lookup failed',
      });

      expect((await readPersonalTasks()).status).toBe(500);
    });
  });
});
