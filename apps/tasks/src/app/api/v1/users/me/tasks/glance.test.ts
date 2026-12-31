import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

// The short list for an overview: the same rights and order, fewer fields.
describe('GET /api/v1/users/me/tasks?view=short', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.admin = createWorkspaceAccessClient(STORE);
  });

  const EMAIL = 'caller@example.test';
  const SECRET = 'not-for-an-overview';
  const row = (name: string, wsId: string, more: object = {}) => ({
    task_id: `task-${name}`,
    task_name: `Task ${name}`,
    task_description: SECRET,
    task_priority: 'normal',
    task_end_date: null as string | null,
    task_created_at: '2026-12-01T00:00:00.000Z',
    override_self_managed: null as boolean | null,
    override_notes: SECRET,
    list_data: {
      id: `list-${name}`,
      name: SECRET,
      status: 'active',
      board: {
        id: `board-${name}`,
        name: `Board ${name}`,
        ws_id: wsId,
        workspaces: { id: wsId, name: `Workspace ${name}` },
      },
    },
    assignees_data: [{ user: { id: VICTIM_ID, display_name: SECRET } }],
    labels_data: [{ label: { id: SECRET } }],
    projects_data: [{ project: { id: SECRET } }],
    ...more,
  });
  const answer = (...rows: object[]) =>
    mocks.rpc.mockResolvedValue({ data: rows, error: null });
  const read = async (query: string) => {
    const { GET } = await import('./route');
    return GET(
      new Request(
        `http://localhost/api/v1/users/me/tasks?${query}`
      ) as NextRequest
    );
  };
  const PERSONAL = 'isPersonal=true';
  const SHORT = `${PERSONAL}&view=short`;
  const idsOf = (tasks: { id: string }[]) => tasks.map(({ id }) => id);
  /** Both lists for the same person. The short one never holds more. */
  const readBoth = async (limit = 20) => {
    const full = await (await read(PERSONAL)).json();
    const short = await (await read(`${SHORT}&limit=${limit}`)).json();
    const all = [...full.overdue, ...full.today, ...full.upcoming];
    expect(idsOf(short.tasks)).toEqual(idsOf(all).slice(0, limit));
    expect(short.totalActiveTasks).toBe(full.totalActiveTasks);
    return short;
  };

  it('returns these fields and no others', async () => {
    answer(
      row('own', OWN_PERSONAL_WS_ID, {
        task_end_date: '2026-01-02T00:00:00.000Z',
        override_self_managed: false,
        override_personal_board_id: 'my-board',
        override_personal_list_id: 'my-list',
      })
    );

    const response = await read(SHORT);
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toEqual({
      tasks: [
        {
          id: 'task-own',
          name: 'Task own',
          end_date: '2026-01-02T00:00:00.000Z',
          list_id: 'list-own',
          board_id: 'board-own',
          board_name: 'Board own',
          workspace_id: OWN_PERSONAL_WS_ID,
          workspace_name: 'Workspace own',
          personal_board_id: 'my-board',
          personal_list_id: 'my-list',
        },
      ],
      totalActiveTasks: 1,
    });
    expect(text).not.toContain(SECRET);
  });

  const share = (name: string, person: object) => ({
    shares: [{ board_id: `board-${name}`, permission: 'view', ...person }],
    authUsers: [
      {
        id: USER_ID,
        email: EMAIL,
        email_confirmed_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  });
  it.each([
    ['their own workspace', 'own', OWN_PERSONAL_WS_ID, {}, true],
    ['a workspace where they are a guest', 'guest', WS_ID, {}, true],
    ['a workspace they left', 'former', OTHER_TEAM_WS_ID, {}, false],
    ["somebody else's personal one", 'other', VICTIM_PERSONAL_WS_ID, {}, false],
    [
      'a board shared with them',
      'shared',
      OTHER_TEAM_WS_ID,
      share('shared', { shared_with_user_id: USER_ID }),
      true,
    ],
    [
      'a board shared with their confirmed email',
      'mailed',
      OTHER_TEAM_WS_ID,
      share('mailed', { shared_with_email: EMAIL }),
      true,
    ],
    [
      'a board whose share is for somebody else',
      'removed',
      OTHER_TEAM_WS_ID,
      share('removed', { shared_with_user_id: VICTIM_ID }),
      false,
    ],
  ])('has the same rights in %s', async (_label, name, wsId, more, isSeen) => {
    mocks.admin = createWorkspaceAccessClient({
      ...STORE,
      ...more,
    } as WorkspaceAccessStore);
    answer(row(name, wsId));

    const short = await readBoth();

    expect(idsOf(short.tasks)).toEqual(isSeen ? [`task-${name}`] : []);
    expect(short.totalActiveTasks).toBe(isSeen ? 1 : 0);
  });

  it('cuts only after the tasks nobody may see are gone', async () => {
    const hidden = Array.from({ length: 9 }, (_, index) =>
      row(`former-${index}`, OTHER_TEAM_WS_ID)
    );
    const seen = Array.from({ length: 9 }, (_, index) =>
      row(`own-${index}`, OWN_PERSONAL_WS_ID)
    );
    answer(...hidden, ...seen);

    const short = await readBoth(7);

    expect(short.tasks).toHaveLength(7);
    expect(JSON.stringify(short)).not.toContain('former');
    expect(short.totalActiveTasks).toBe(9);
    const full = {
      p_user_id: USER_ID,
      p_ws_id: undefined,
      p_include_deleted: false,
      p_list_statuses: ['not_started', 'active', 'review', 'done'],
      p_exclude_personally_completed: false,
      p_exclude_personally_unassigned: false,
      p_filter_ws_ids: undefined,
      p_filter_board_ids: undefined,
      p_filter_label_ids: undefined,
      p_filter_project_ids: undefined,
      p_filter_self_managed_only: false,
    };
    const rpc = 'get_user_tasks_with_relations';
    expect(mocks.rpc.mock.calls).toStrictEqual([
      [rpc, full],
      [rpc, { ...full, p_list_statuses: ['not_started', 'active'] }],
    ]);
  });

  it('keeps active tasks and counts without other statuses', async () => {
    const listed = (status: string | null) => {
      const task = row(status ?? 'missing', OWN_PERSONAL_WS_ID);
      return { ...task, list_data: { ...task.list_data, status } };
    };
    const open = [listed('active'), listed('not_started')];
    const rest = [null, 'closed', 'documents', 'done', 'review'].map(listed);
    answer(...open);
    const data = [...rest, ...open];
    mocks.rpc.mockResolvedValueOnce({ data, error: null });
    const short = await readBoth();
    expect(idsOf(short.tasks)).toEqual(['task-active', 'task-not_started']);
    expect(short.totalActiveTasks).toBe(2);
  });

  it('leaves out review and done with the same order and limit', async () => {
    const listed = (name: string, status: string, end: string | null) => {
      const task = row(name, OWN_PERSONAL_WS_ID, { task_end_date: end });
      return { ...task, list_data: { ...task.list_data, status } };
    };
    const open = Array.from({ length: 9 }, (_, index) =>
      listed(
        `open-${index}`,
        index % 2 ? 'active' : 'not_started',
        index < 4 ? `2026-01-0${index + 1}T00:00:00.000Z` : null
      )
    );
    // More finished tasks than the database returns rows, and they come first.
    const finished = Array.from({ length: 1000 }, (_, index) =>
      listed(
        `finished-${index}`,
        index % 2 ? 'review' : 'done',
        '2026-01-09T00:00:00.000Z'
      )
    );
    const stored = (rows: typeof open) =>
      mocks.rpc.mockImplementation(
        async (_name: string, args: { p_list_statuses: string[] }) => ({
          data: rows
            .filter(({ list_data }) =>
              args.p_list_statuses.includes(list_data.status)
            )
            .slice(0, 1000),
          error: null,
        })
      );
    const short = async (limit: number) =>
      (await read(`${SHORT}&limit=${limit}`)).json();

    stored(open);
    const alone = [await short(7), await short(20)];
    stored([...finished, ...open]);

    expect([await short(7), await short(20)]).toEqual(alone);
    // The full list reads all four statuses, so here its rows run out before
    // the open tasks. Its total can be lower than the one of the short list.
    const full = await (await read(PERSONAL)).json();
    expect(full.totalActiveTasks).toBe(0);
    expect(idsOf(alone[0].tasks)).toEqual(
      [3, 2, 1, 0, 4, 5, 6].map((index) => `task-open-${index}`)
    );
    expect(alone[1].tasks).toHaveLength(9);
    expect(alone[0].totalActiveTasks).toBe(9);
  });

  it('puts overdue before undated and leaves out hidden tasks', async () => {
    const late = { task_end_date: '2026-01-02T00:00:00.000Z' };
    const done = {
      override_self_managed: true,
      override_completed_at: '2026-12-02T00:00:00.000Z',
    };
    answer(
      row('open', OWN_PERSONAL_WS_ID),
      row('done', OWN_PERSONAL_WS_ID, done),
      row('late', OWN_PERSONAL_WS_ID, late)
    );

    const short = await readBoth();

    expect(idsOf(short.tasks)).toEqual(['task-late', 'task-open']);
  });

  describe('deadline sample', () => {
    const at = (hour: number, day = 26) => new Date(2026, 11, day, hour);
    const due = (name: string, when: Date) =>
      row(name, OWN_PERSONAL_WS_ID, { task_end_date: when.toISOString() });
    const sample = async (limit = 7) => {
      const response = await read(`${SHORT}&limit=${limit}`);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(JSON.stringify(body)).not.toContain(SECRET);
      return { ids: idsOf(body.tasks), total: body.totalActiveTasks };
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(at(12));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('keeps today and next visible with 942 overdue', async () => {
      const old = Array.from({ length: 940 }, (_, i) =>
        due(`old-${i}`, at(1, 1))
      );
      answer(
        ...old,
        due('last', at(10)),
        due('recent', at(11)),
        due('now', at(12)),
        due('one', at(13)),
        due('two', at(14)),
        due('three', at(15)),
        due('later', at(9, 29)),
        due('near', at(9, 27)),
        due('next', at(9, 28)),
        row('private', OTHER_TEAM_WS_ID, {
          task_end_date: at(12).toISOString(),
        })
      );
      expect(await sample()).toEqual({
        ids: [
          'task-now',
          'task-one',
          'task-two',
          'task-near',
          'task-next',
          'task-recent',
          'task-last',
        ],
        total: 949,
      });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
      expect((await sample(1)).ids).toEqual(['task-now']);
      expect((await sample(2)).ids).toEqual(['task-now', 'task-near']);
      expect((await sample(20)).ids).toHaveLength(20);
      const full = await (await read(PERSONAL)).json();
      expect(full.overdue).toHaveLength(942);
      expect(full.overdue[0].id).toMatch(/^task-old-/);
      expect(full.today).toHaveLength(4);
      expect(full.upcoming).toHaveLength(3);
      expect(full.totalActiveTasks).toBe(949);
    });

    it('compares offsets and breaks ties by id', async () => {
      const offset = (date: Date) =>
        new Date(date.getTime() + 7 * 3_600_000)
          .toISOString()
          .replace('Z', '+07:00');
      const rows = [
        due('z', at(12)),
        row('a', OWN_PERSONAL_WS_ID, { task_end_date: offset(at(12)) }),
        row('before', OWN_PERSONAL_WS_ID, { task_end_date: offset(at(11)) }),
        due('past', at(9)),
        due('midnight', at(0, 27)),
        due('tonight', at(23)),
      ];
      for (const order of [rows, [...rows].reverse()]) {
        answer(...order);
        expect((await sample(4)).ids).toEqual([
          'task-a',
          'task-z',
          'task-midnight',
          'task-before',
        ]);
      }
    });

    it('backfills a missing group and takes the nearest ties', async () => {
      answer(
        due('z', at(11)),
        due('a', at(11)),
        due('old', at(8)),
        due('next', at(0, 27)),
        due('later', at(0, 28)),
        due('last', at(0, 29))
      );
      expect(await sample(4)).toEqual({
        ids: ['task-next', 'task-later', 'task-a', 'task-z'],
        total: 6,
      });
    });

    it('respects midnight, the horizon and due overrides', async () => {
      vi.setSystemTime(at(0));
      answer(
        due('yesterday', at(23, 25)),
        due('start', at(0)),
        due('tomorrow', at(0, 27)),
        due('last-day', at(23, 33)),
        due('outside', at(0, 34)),
        row('moved', OWN_PERSONAL_WS_ID, {
          task_end_date: at(0, 34).toISOString(),
          override_self_managed: true,
          override_due_date_override: at(1).toISOString(),
        })
      );
      expect(await sample()).toEqual({
        ids: [
          'task-start',
          'task-moved',
          'task-tomorrow',
          'task-last-day',
          'task-yesterday',
        ],
        total: 5,
      });
    });

    it('fills spare places by priority with stable ties', async () => {
      answer(
        row('z', OWN_PERSONAL_WS_ID),
        row('a', OWN_PERSONAL_WS_ID),
        row('high', OWN_PERSONAL_WS_ID, { task_priority: 'high' }),
        due('recent', at(11)),
        due('old', at(8))
      );
      expect(await sample()).toEqual({
        ids: ['task-recent', 'task-old', 'task-high', 'task-a', 'task-z'],
        total: 5,
      });
    });
  });

  it('returns seven tasks without a limit, and none in the same shape', async () => {
    answer(
      ...Array.from({ length: 9 }, (_, index) =>
        row(`own-${index}`, OWN_PERSONAL_WS_ID)
      )
    );
    expect((await (await read(SHORT)).json()).tasks).toHaveLength(7);
    answer();
    await expect((await read(SHORT)).json()).resolves.toEqual({
      tasks: [],
      totalActiveTasks: 0,
    });
  });

  it('refuses a workspace the caller cannot read', async () => {
    const response = await read(
      `wsId=${OTHER_TEAM_WS_ID}&isPersonal=false&view=short`
    );
    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  // The addresses of the desktop app, in both of their forms: `glance` in the
  // installed ones, which count on every open task, and `short` in later ones.
  const desktop = (
    wsId: string,
    isPersonal: boolean,
    view: 'glance' | 'short' = 'short'
  ) =>
    `wsId=${wsId}&isPersonal=${isPersonal}&completedLimit=0&view=${view}&limit=7`;

  it.each([
    ['its personal scope', OWN_PERSONAL_WS_ID, true, undefined],
    ['one workspace', WS_ID, false, WS_ID],
  ])(
    'sends an installed desktop app every open task in %s',
    async (_label, wsId, isPersonal, scope) => {
      answer(
        ...Array.from({ length: 9 }, (_, index) => row(`open-${index}`, wsId))
      );
      const installed = desktop(wsId, isPersonal, 'glance');
      const response = await read(installed);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.upcoming).toHaveLength(9);
      expect(body.totalActiveTasks).toBe(9);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_user_tasks_with_relations',
        expect.objectContaining({
          p_ws_id: scope,
          p_list_statuses: ['not_started', 'active', 'review', 'done'],
        })
      );

      // Exactly what it gets without a view, whatever the limit says.
      const plain = installed.replace('&view=glance&limit=7', '');
      expect(body).toEqual(await (await read(plain)).json());
      const odd = await read(installed.replace('limit=7', 'limit=many'));
      expect(body).toEqual(await odd.json());
    }
  );

  it('refuses an installed desktop app a workspace the caller cannot read', async () => {
    const response = await read(desktop(OTHER_TEAM_WS_ID, false, 'glance'));
    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['its personal scope', OWN_PERSONAL_WS_ID, true, undefined],
    ['one workspace', WS_ID, false, WS_ID],
  ])(
    'answers the desktop app in %s',
    async (_label, wsId, isPersonal, scope) => {
      answer(
        ...Array.from({ length: 9 }, (_, index) => row(`open-${index}`, wsId))
      );
      const response = await read(desktop(wsId, isPersonal));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(Object.keys(body)).toEqual(['tasks', 'totalActiveTasks']);
      expect(body.tasks).toHaveLength(7);
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(body.totalActiveTasks).toBe(9);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_user_tasks_with_relations',
        expect.objectContaining({ p_user_id: USER_ID, p_ws_id: scope })
      );
    }
  );

  it('refuses the desktop app a workspace the caller cannot read', async () => {
    const response = await read(desktop(OTHER_TEAM_WS_ID, false));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    'view=',
    'view=full',
    'view=short&view=short',
    'view=glance&view=glance',
    'view=glance&view=short',
    'view=short&limit=',
    'view=short&limit=0',
    'view=short&limit=-1',
    'view=short&limit=21',
    'view=short&limit=999999999999',
    'view=short&limit=7.5',
    'view=short&limit=many',
    'view=short&limit=5&limit=6',
  ])('answers 400 to %s without reading tasks', async (query) => {
    const response = await read(`${PERSONAL}&${query}`);
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('leaves the full answer alone, also with a limit', async () => {
    answer(row('own', OWN_PERSONAL_WS_ID), row('guest', WS_ID));
    const full = await (await read(PERSONAL)).json();
    expect(full.upcoming).toHaveLength(2);
    expect(full.upcoming[0]).toMatchObject({
      description: SECRET,
      labels: [{ label: { id: SECRET } }],
    });
    expect(Object.keys(full).sort()).toEqual([
      'completed',
      'completedPage',
      'hasMoreCompleted',
      'overdue',
      'today',
      'totalActiveTasks',
      'totalCompletedTasks',
      'upcoming',
    ]);
    await expect((await read(`${PERSONAL}&limit=1`)).json()).resolves.toEqual(
      full
    );
  });
});
