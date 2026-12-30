import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceAccessClient,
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

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const supabase = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'user_board_list_overrides') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => Promise.resolve({ data: [], error: null })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { admin: null as unknown, rpc, supabase };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn((wsId: string) => Promise.resolve(wsId)),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: { supabase: typeof mocks.supabase; user: { id: string } }
      ) => Promise<Response>
    ) =>
    (request: NextRequest) =>
      handler(request, { supabase: mocks.supabase, user: { id: USER_ID } }),
}));

async function readDashboard(wsId = WS_ID, query = '') {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/users/me/tasks?wsId=${wsId}&isPersonal=false${query}`
    ) as NextRequest
  );
}

describe('GET /api/v1/users/me/tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.admin = createWorkspaceAccessClient(STORE);
  });

  it('returns empty buckets when the caller has no tasks', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await readDashboard();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      overdue: [],
      today: [],
      upcoming: [],
      totalActiveTasks: 0,
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_user_tasks_with_relations',
      expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
    );
  });

  it('maps a workspace access denial to a generic 403', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Workspace access denied' },
    });

    const response = await readDashboard();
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

    const response = await readDashboard();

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
      const response = await readDashboard(wsId);

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_user_tasks_with_relations',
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
    ])('refuses %s with a generic 403', async (_label, wsId) => {
      const response = await readDashboard(wsId);

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('answers 500 without reading tasks when the scope lookup fails', async () => {
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        failOn: 'workspaces',
      });

      const response = await readDashboard(WS_ID);

      expect(response.status).toBe(500);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
  });

  // The personal dashboard spans workspaces and follows the caller's current
  // memberships.
  describe('personal scope', () => {
    const row = (name: string, wsId: string) => ({
      task_id: `task-${name}`,
      task_name: `Task ${name}`,
      task_priority: 'normal',
      task_end_date: null,
      task_created_at: '2026-12-01T00:00:00.000Z',
      override_self_managed: null,
      list_data: {
        id: `list-${name}`,
        name: `List ${name}`,
        status: 'active',
        board: { id: `board-${name}`, name: `Board ${name}`, ws_id: wsId },
      },
      assignees_data: [],
      labels_data: [],
      projects_data: [],
    });

    async function readPersonalDashboard(query = '') {
      const { GET } = await import('./route');
      return GET(
        new Request(
          `http://localhost/api/v1/users/me/tasks?isPersonal=true${query}`
        ) as NextRequest
      );
    }

    beforeEach(() => {
      mocks.rpc.mockResolvedValue({
        data: [
          row('own', OWN_PERSONAL_WS_ID),
          row('guest', WS_ID),
          row('former', OTHER_TEAM_WS_ID),
          row('other-personal', VICTIM_PERSONAL_WS_ID),
        ],
        error: null,
      });
    });

    it('returns the tasks of workspaces the caller belongs to now', async () => {
      const response = await readPersonalDashboard();

      expect(response.status).toBe(200);
      const body = await response.json();
      const ids = [...body.overdue, ...body.today, ...body.upcoming].map(
        (task: { id: string }) => task.id
      );
      expect(ids.sort()).toEqual(['task-guest', 'task-own']);
      expect(body.totalActiveTasks).toBe(2);
    });

    it('leaves workspace labels and projects out of a shared board', async () => {
      const metadata = {
        labels_data: [{ label: { id: 'label-1' } }],
        projects_data: [{ project: { id: 'project-1' } }],
      };
      mocks.rpc.mockResolvedValue({
        data: [
          { ...row('guest', WS_ID), ...metadata },
          { ...row('former', OTHER_TEAM_WS_ID), ...metadata },
          { ...row('other-personal', VICTIM_PERSONAL_WS_ID), ...metadata },
        ],
        error: null,
      });
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        shares: ['board-former', 'board-other-personal'].map((board_id) => ({
          board_id,
          permission: 'view',
          shared_with_user_id: USER_ID,
        })),
      });

      const body = await (await readPersonalDashboard()).json();
      const metadataByTask = Object.fromEntries(
        body.upcoming.map(
          (task: { id: string; labels: unknown[]; projects: unknown[] }) => [
            task.id,
            [task.labels.length, task.projects.length],
          ]
        )
      );

      expect(metadataByTask).toEqual({
        'task-guest': [1, 1],
        'task-former': [0, 0],
        'task-other-personal': [0, 0],
      });
    });

    it('answers 500 when a membership lookup fails', async () => {
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        failOn: 'workspace_members',
      });

      expect((await readPersonalDashboard()).status).toBe(500);
    });

    // `include=later` is an extra: the groups older callers read stay the same.
    describe('include=later', () => {
      const inDays = (days: number) =>
        new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      const due = (name: string, days: number, wsId = WS_ID) => ({
        ...row(name, wsId),
        task_end_date: inDays(days),
      });
      const ids = (tasks: { id: string }[]) => tasks.map((task) => task.id);

      async function read(query = '') {
        const response = await readPersonalDashboard(query);
        expect(response.status).toBe(200);
        return response.json();
      }

      it('returns open tasks due after the upcoming window, soonest first', async () => {
        const moved = {
          ...due('moved', 2),
          override_self_managed: true,
          override_due_date_override: inDays(45),
        };
        const finished = due('finished', 30);
        finished.list_data.status = 'done';
        mocks.rpc.mockResolvedValue({
          data: [
            due('far', 60),
            moved,
            finished,
            due('soon', 3),
            due('near', 20),
          ],
          error: null,
        });

        const plain = await read();
        const body = await read('&include=later');

        expect(ids(body.later)).toEqual([
          'task-near',
          'task-moved',
          'task-far',
        ]);
        expect(body.totalLaterTasks).toBe(3);
        expect(ids(body.upcoming)).toEqual(['task-soon']);
        expect(body.totalActiveTasks).toBe(1);

        const { later: _later, totalLaterTasks: _total, ...rest } = body;
        expect(rest).toEqual(plain);
        expect(plain).not.toHaveProperty('later');
        expect(plain).not.toHaveProperty('totalLaterTasks');
      });

      it('leaves out tasks the caller may not read', async () => {
        mocks.rpc.mockResolvedValue({
          data: [
            due('guest', 20),
            due('former', 21, OTHER_TEAM_WS_ID),
            due('other-personal', 22, VICTIM_PERSONAL_WS_ID),
          ],
          error: null,
        });

        const body = await read('&include=later');

        expect(ids(body.later)).toEqual(['task-guest']);
        expect(body.totalLaterTasks).toBe(1);
      });

      it('returns at most 200 tasks and counts all of them', async () => {
        mocks.rpc.mockResolvedValue({
          data: Array.from({ length: 205 }, (_, i) => due(`${i}`, 220 - i)),
          error: null,
        });

        const body = await read('&include=later');

        expect(body.later).toHaveLength(200);
        expect(body.later[0].id).toBe('task-204');
        expect(body.totalLaterTasks).toBe(205);
      });

      it('returns an empty group when the caller has no tasks', async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });

        expect(await read('&include=later')).toMatchObject({
          later: [],
          totalLaterTasks: 0,
        });
        expect(await read()).not.toHaveProperty('later');
      });
    });
    // `finishedSince` is an extra too. It says when, and nothing else of a task.
    describe('finishedSince', () => {
      const daysAgo = (days: number) =>
        new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      const done = (name: string, at: string | null, wsId = WS_ID) => {
        const task = { ...row(name, wsId), task_completed_at: at };
        task.list_data.status = 'done';
        return task;
      };
      const since = (value: string) =>
        `&finishedSince=${encodeURIComponent(value)}`;

      it('returns when tasks were finished, newest first', async () => {
        const [recent, older, mine, start] = [2, 6, 4, 7].map(daysAgo);
        const personal = {
          ...row('personal', WS_ID),
          override_self_managed: true,
          override_completed_at: mine,
        };
        const review = done('review', null);
        review.list_data.status = 'review';
        mocks.rpc.mockResolvedValue({
          data: [
            done('older', older!),
            row('open', WS_ID),
            done('before', daysAgo(8)),
            review,
            personal,
            done('recent', recent!),
          ],
          error: null,
        });

        const plain = await (await readPersonalDashboard()).json();
        const body = await (await readPersonalDashboard(since(start!))).json();

        expect(body.finished).toEqual([
          { id: 'task-recent', finished_at: recent },
          { id: 'task-personal', finished_at: mine },
          { id: 'task-older', finished_at: older },
        ]);
        expect(body.totalFinishedTasks).toBe(3);

        const {
          finished: _finished,
          totalFinishedTasks: _total,
          finishedSince,
          ...rest
        } = body;
        expect(finishedSince).toBe(start);
        expect(rest).toEqual(plain);
        for (const name of ['finished', 'totalFinishedTasks', 'finishedSince'])
          expect(plain).not.toHaveProperty(name);
      });

      it('leaves out tasks the caller may not read', async () => {
        mocks.rpc.mockResolvedValue({
          data: [
            done('guest', daysAgo(1)),
            done('former', daysAgo(1), OTHER_TEAM_WS_ID),
            done('other-personal', daysAgo(1), VICTIM_PERSONAL_WS_ID),
          ],
          error: null,
        });

        const body = await (
          await readPersonalDashboard(since(daysAgo(7)))
        ).json();

        expect(body.finished.map(({ id }: { id: string }) => id)).toEqual([
          'task-guest',
        ]);
        expect(body.totalFinishedTasks).toBe(1);
      });

      it('returns at most 1000 rows and counts all of them', async () => {
        mocks.rpc.mockResolvedValue({
          data: Array.from({ length: 1003 }, (_, i) =>
            done(`${i}`, daysAgo(i / 100))
          ),
          error: null,
        });

        const body = await (
          await readPersonalDashboard(since(daysAgo(30)))
        ).json();

        expect(body.finished).toHaveLength(1000);
        expect(body.finished[0].id).toBe('task-0');
        expect(body.totalFinishedTasks).toBe(1003);
      });

      it('goes back 366 days at most, and says from when it counted', async () => {
        mocks.rpc.mockResolvedValue({
          data: [done('inside', daysAgo(360)), done('outside', daysAgo(370))],
          error: null,
        });

        const body = await (
          await readPersonalDashboard(since(daysAgo(900)))
        ).json();

        expect(body.totalFinishedTasks).toBe(1);
        const days = (Date.now() - Date.parse(body.finishedSince)) / 86_400_000;
        expect(days).toBeGreaterThan(365.9);
        expect(days).toBeLessThan(366.1);
      });

      it.each(['', 'yesterday', '2026-12-01', '2026-13-01T00:00:00Z'])(
        'refuses %j before reading any task',
        async (value) => {
          const response = await readPersonalDashboard(since(value));

          expect(response.status).toBe(400);
          expect(mocks.rpc).not.toHaveBeenCalled();
        }
      );

      it('returns an empty group when the caller has no tasks', async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });
        const start = daysAgo(7);

        expect(
          await (await readPersonalDashboard(since(start))).json()
        ).toMatchObject({
          finished: [],
          totalFinishedTasks: 0,
          finishedSince: start,
        });
      });
    });

    describe('both extras together', () => {
      const DAY = 24 * 60 * 60 * 1000;
      const inDays = (days: number) =>
        new Date(Date.now() + days * DAY).toISOString();
      const both = `&include=later&finishedSince=${inDays(-7)}`;
      const later = (name: string, wsId: string) => ({
        ...row(name, wsId),
        task_end_date: inDays(20),
        labels_data: [{ label: { id: 'label-1' } }],
        projects_data: [{ project: { id: 'project-1' } }],
      });
      const finished = (name: string, wsId: string) => {
        const task = { ...row(name, wsId), task_completed_at: inDays(-1) };
        task.list_data.status = 'done';
        return task;
      };

      it('keeps to the workspace that was asked for', async () => {
        mocks.rpc.mockResolvedValue({
          data: [
            later('open', WS_ID),
            finished('done', WS_ID),
            later('former-open', OTHER_TEAM_WS_ID),
            finished('former-done', OTHER_TEAM_WS_ID),
          ],
          error: null,
        });

        const body = await (await readDashboard(WS_ID, both)).json();

        expect(mocks.rpc).toHaveBeenCalledWith(
          'get_user_tasks_with_relations',
          expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
        );
        expect(body.later).toMatchObject([{ id: 'task-open' }]);
        expect(body.totalLaterTasks).toBe(1);
        expect(body.finished).toMatchObject([{ id: 'task-done' }]);
        expect(body.totalFinishedTasks).toBe(1);
      });

      it('refuses a workspace the caller does not belong to', async () => {
        const response = await readDashboard(OTHER_TEAM_WS_ID, both);

        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
        expect(mocks.rpc).not.toHaveBeenCalled();
      });

      it('includes a shared board without its labels and projects', async () => {
        mocks.rpc.mockResolvedValue({
          data: [
            later('shared', OTHER_TEAM_WS_ID),
            finished('shared-done', OTHER_TEAM_WS_ID),
            later('unshared', OTHER_TEAM_WS_ID),
            finished('unshared-done', OTHER_TEAM_WS_ID),
          ],
          error: null,
        });
        mocks.admin = createWorkspaceAccessClient({
          ...STORE,
          shares: ['board-shared', 'board-shared-done'].map((board_id) => ({
            board_id,
            permission: 'view',
            shared_with_user_id: USER_ID,
          })),
        });

        const body = await (await readPersonalDashboard(both)).json();

        expect(body.later).toMatchObject([
          { id: 'task-shared', labels: [], projects: [] },
        ]);
        expect(body.totalLaterTasks).toBe(1);
        expect(body.finished).toMatchObject([{ id: 'task-shared-done' }]);
        expect(body.totalFinishedTasks).toBe(1);
      });

      it('changes nothing for view=glance', async () => {
        mocks.rpc.mockResolvedValue({
          data: [
            row('open', WS_ID),
            later('later', WS_ID),
            finished('done', WS_ID),
          ],
          error: null,
        });

        const plain = await readPersonalDashboard('&view=glance');
        const asked = await readPersonalDashboard(`&view=glance${both}`);

        expect(asked.status).toBe(200);
        const body = await asked.json();
        expect(body).toEqual(await plain.json());
        expect(body.tasks).toMatchObject([{ id: 'task-open' }]);
      });

      it("counts a task from its own time before the person's own", async () => {
        const [team, person] = [inDays(-1), inDays(-3)];
        mocks.rpc.mockResolvedValue({
          data: [
            {
              ...finished('both', WS_ID),
              task_completed_at: team,
              override_self_managed: true,
              override_completed_at: person,
            },
          ],
          error: null,
        });

        const body = await (await readPersonalDashboard(both)).json();

        expect(body.finished).toEqual([{ id: 'task-both', finished_at: team }]);
      });
    });
  });
});
