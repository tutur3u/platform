import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Route behaviour inside an enabled Invoices module; the gate has its own suite.
vi.mock('@/lib/invoice-route-access');

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  resolveFinanceRouteAuthContext: vi.fn(),
  serverError: vi.fn(),
  plannedDates: vi.fn(),
  readScope: vi.fn(),
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/planned-session-dates', () => ({
  listPlannedUserGroupSessionDatesByGroupIds: (
    ...args: Parameters<typeof mocks.plannedDates>
  ) => mocks.plannedDates(...args),
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/contacts-read-scope', () => ({
  getContactsGroupReadScope: mocks.readScope,
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: (
    ...args: Parameters<typeof mocks.resolveFinanceRouteAuthContext>
  ) => mocks.resolveFinanceRouteAuthContext(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: {
    error: (...args: Parameters<typeof mocks.serverError>) =>
      mocks.serverError(...args),
  },
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));

const subscriptionContextRoutePath = resolve(
  process.cwd(),
  'src/app/api/v1/workspaces/[wsId]/finance/invoices/subscription/context/route.ts'
);

function createThenableQuery<T>(response: T) {
  const data = (response as { data?: unknown[] }).data;
  const promise = Promise.resolve({ ...response, count: data?.length ?? null });
  const query = {
    range: vi.fn(() => query),
    eq: vi.fn(() => query),
    gte: vi.fn(() => query),
    in: vi.fn(() => query),
    lt: vi.fn(() => query),
    lte: vi.fn(() => query),
    not: vi.fn(() => query),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
    single: vi.fn(async () => response),
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return query;
}

const validGroup = (
  group_id: string,
  ending_date: string | null = null,
  starting_date: string | null = null,
  created_at: string | null = '2025-01-01T00:00:00+00:00'
) => ({
  group_id,
  created_at,
  workspace_user_groups: { ending_date, starting_date, ws_id: 'ws-1' },
});

const get = async (tables: Record<string, unknown>, query: string) => {
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: 'ws-1',
      permissions: withPermissions(['create_invoices']),
      sbAdmin: { from: vi.fn((table: string) => tables[table]) },
    },
  });
  const { GET } = await import('./route');
  const response = await GET(new Request(`http://localhost/api?${query}`), {
    params: Promise.resolve({ wsId: 'ws-1' }),
  });
  return response.json();
};
const rows = (data: unknown) => createThenableQuery({ data, error: null });

function withPermissions(granted: string[]) {
  return {
    withoutPermission: vi.fn(
      (permission: string) => !granted.includes(permission)
    ),
  };
}

describe('subscription invoice context route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.resolveFinanceRouteAuthContext.mockResolvedValue({});
    mocks.plannedDates.mockResolvedValue(new Map());
  });

  it('uses only completed invoices as paid subscription coverage', () => {
    const source = readFileSync(subscriptionContextRoutePath, 'utf8');

    expect(source).toContain(
      'workspace_user_groups!workspace_user_roles_users_role_id_fkey!inner(ws_id, starting_date, ending_date)'
    );
    expect(source).toContain(
      'finance_invoices!inner(valid_until, created_at, completed_at, subscription_months)'
    );
    expect(source).toContain(
      ".not('finance_invoices.completed_at', 'is', null)"
    );
  });

  it('returns the completed invoice with the furthest valid_until for each group', async () => {
    mocks.plannedDates.mockResolvedValue(
      new Map([
        ['group-1', ['2026-05-31', '2026-06-05', '2026-08-28', '2026-09-01']],
      ])
    );
    const validGroupsQuery = createThenableQuery({
      data: [validGroup('group-1')],
      error: null,
    });
    const attendanceQuery = createThenableQuery({
      data: [],
      error: null,
    });
    const latestInvoicesQuery = createThenableQuery({
      data: [
        {
          finance_invoices: {
            completed_at: null,
            created_at: '2026-07-10T00:00:00.000Z',
            valid_until: '2026-08-01',
          },
          user_group_id: 'group-1',
        },
        {
          finance_invoices: {
            completed_at: '2026-06-10T00:00:00.000Z',
            created_at: '2026-06-10T00:00:00.000Z',
            valid_until: '2026-06-01',
          },
          user_group_id: 'group-1',
        },
        {
          finance_invoices: {
            completed_at: '2026-08-10T00:00:00.000Z',
            created_at: '2026-08-10T00:00:00.000Z',
            valid_until: null,
          },
          user_group_id: 'group-1',
        },
        {
          finance_invoices: {
            completed_at: '2026-05-10T00:00:00.000Z',
            created_at: '2026-05-10T00:00:00.000Z',
            valid_until: '2026-07-01',
          },
          user_group_id: 'group-1',
        },
      ],
      error: null,
    });

    const sbAdmin = {
      from: vi.fn((table: string) => {
        if (table === 'workspace_user_groups_users') return validGroupsQuery;
        if (table === 'user_group_attendance') return attendanceQuery;
        if (table === 'finance_invoice_user_groups') {
          return latestInvoicesQuery;
        }
        if (table === 'workspaces') {
          return createThenableQuery({
            data: { timezone: 'Asia/Ho_Chi_Minh' },
            error: null,
          });
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin,
      },
    });

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/finance/invoices/subscription/context?userId=user-1&month=2026-06&monthCount=3&groupIds=group-1'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      attendance: [],
      scheduledSessionsByGroupId: {
        'group-1': ['2026-06-05', '2026-08-28'],
      },
      latestInvoices: [
        {
          created_at: '2026-05-10T00:00:00.000Z',
          group_id: 'group-1',
          valid_until: '2026-07-01',
        },
      ],
    });
    expect(latestInvoicesQuery.not).toHaveBeenCalledWith(
      'finance_invoices.completed_at',
      'is',
      null
    );
    expect(attendanceQuery.gte).toHaveBeenCalledWith('date', '2026-06-01');
    expect(attendanceQuery.lt).toHaveBeenCalledWith('date', '2026-09-01');
    expect(mocks.plannedDates).toHaveBeenCalledWith(
      expect.objectContaining({
        groupIds: ['group-1'],
        timezone: 'Asia/Ho_Chi_Minh',
        wsId: 'ws-1',
      })
    );
    expect(validGroupsQuery.select).toHaveBeenCalledWith(
      'group_id, created_at, workspace_user_groups!workspace_user_roles_users_role_id_fkey!inner(ws_id, starting_date, ending_date)'
    );
  });

  it('preserves separate exact coverage records alongside a legacy cutoff', async () => {
    const validGroups = createThenableQuery({
      data: [validGroup('g1')],
      error: null,
    });
    const attendance = createThenableQuery({ data: [], error: null });
    const history = createThenableQuery({
      data: [
        {
          user_group_id: 'g1',
          finance_invoices: {
            completed_at: '2026-01-01',
            created_at: '2026-01-01',
            valid_until: '2026-02-01',
            subscription_months: null,
          },
        },
        {
          user_group_id: 'g1',
          finance_invoices: {
            completed_at: '2026-03-01',
            created_at: '2026-03-01',
            valid_until: '2026-04-01',
            subscription_months: ['2026-03-01'],
          },
        },
        {
          user_group_id: 'g1',
          finance_invoices: {
            completed_at: '2026-05-01',
            created_at: '2026-05-01',
            valid_until: '2026-06-01',
            subscription_months: ['2026-05-01'],
          },
        },
        {
          user_group_id: 'g1',
          finance_invoices: {
            completed_at: null,
            created_at: '2026-06-01',
            valid_until: '2026-07-01',
            subscription_months: ['2026-06-01'],
          },
        },
      ],
      error: null,
    });
    const sbAdmin = {
      from: vi.fn((table: string) =>
        table === 'workspace_user_groups_users'
          ? validGroups
          : table === 'user_group_attendance'
            ? attendance
            : table === 'workspaces'
              ? createThenableQuery({
                  data: { timezone: 'Asia/Ho_Chi_Minh' },
                  error: null,
                })
              : history
      ),
    };
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin,
      },
    });
    const { GET } = await import('./route');
    const response = await GET(
      new Request('http://localhost/api?userId=u1&month=2026-02&groupIds=g1'),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );
    expect(response.status).toBe(200);
    expect((await response.json()).latestInvoices).toEqual([
      { group_id: 'g1', created_at: '2026-01-01', valid_until: '2026-02-01' },
      {
        group_id: 'g1',
        created_at: '2026-03-01',
        valid_until: '2026-04-01',
        covered_months: ['2026-03-01'],
      },
      {
        group_id: 'g1',
        created_at: '2026-05-01',
        valid_until: '2026-06-01',
        covered_months: ['2026-05-01'],
      },
    ]);
    expect(history.eq).toHaveBeenCalledWith('finance_invoices.ws_id', 'ws-1');
  });

  it('counts a mark without a lesson only when it stands for a lesson of its own', async () => {
    const lessonId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const mark = (
      date: string,
      lesson: number | null,
      status: string,
      group_id = 'g1'
    ) => ({
      date,
      group_id,
      session_id: lesson === null ? null : lessonId(lesson),
      status,
    });
    const lessons = createThenableQuery({
      data: [2, 3, 5, 5, 6, 6].map((day, index) => ({
        group_id: 'g1',
        id: lessonId(index + 1),
        start_timezone: 'Asia/Ho_Chi_Minh',
        starts_at: `2026-02-0${day}T0${index + 1}:00:00Z`,
      })),
      error: null,
    });
    const attendance = createThenableQuery({
      data: [
        // Marked twice for one lesson.
        mark('2026-02-02', null, 'PRESENT'),
        mark('2026-02-02', 1, 'PRESENT'),
        // The lesson says absent.
        mark('2026-02-03', 2, 'ABSENT'),
        mark('2026-02-03', null, 'PRESENT'),
        // The only mark of the day, and another class on a lesson day.
        mark('2026-02-04', null, 'PRESENT'),
        mark('2026-02-02', null, 'LATE', 'g2'),
        // Two lessons on one day, both marked.
        mark('2026-02-05', 3, 'PRESENT'),
        mark('2026-02-05', 4, 'LATE'),
        mark('2026-02-05', null, 'PRESENT'),
        // Two lessons on one day, one without a mark of its own.
        mark('2026-02-06', 5, 'PRESENT'),
        mark('2026-02-06', null, 'LATE'),
      ],
      error: null,
    });
    const others = createThenableQuery({
      data: [validGroup('g1'), validGroup('g2')],
      error: null,
    });
    const history = createThenableQuery({ data: [], error: null });
    const workspace = createThenableQuery({
      data: { timezone: 'Asia/Ho_Chi_Minh' },
      error: null,
    });
    const tables: Record<string, unknown> = {
      finance_invoice_user_groups: history,
      user_group_attendance: attendance,
      workspace_user_groups_users: others,
      workspaces: workspace,
    };
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin: {
          from: vi.fn((table: string) => tables[table]),
          schema: vi.fn(() => ({ from: vi.fn(() => lessons) })),
        },
      },
    });

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'http://localhost/api?userId=u1&month=2026-02&groupIds=g1&groupIds=g2'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(200);
    expect((await response.json()).attendance).toEqual([
      { date: '2026-02-02', group_id: 'g1', status: 'PRESENT' },
      { date: '2026-02-03', group_id: 'g1', status: 'ABSENT' },
      { date: '2026-02-04', group_id: 'g1', status: 'PRESENT' },
      { date: '2026-02-02', group_id: 'g2', status: 'LATE' },
      { date: '2026-02-05', group_id: 'g1', status: 'PRESENT' },
      { date: '2026-02-05', group_id: 'g1', status: 'LATE' },
      { date: '2026-02-06', group_id: 'g1', status: 'PRESENT' },
      { date: '2026-02-06', group_id: 'g1', status: 'LATE' },
    ]);
  });

  it.each([
    ['the web form', 'auto', '2026-07-31T17:00:00+00:00'],
    ['Teach and the phone app', null, '2026-08-01T00:00:00+00:00'],
  ])(
    'stops on the last day of a class saved by %s',
    async (_, timezone, ending_date) => {
      const days = ['2026-08-01', '2026-08-08', '2026-08-29'];
      mocks.plannedDates.mockResolvedValue(
        new Map([
          ['g1', days],
          ['g2', days],
        ])
      );
      const tables: Record<string, unknown> = {
        finance_invoice_user_groups: createThenableQuery({
          data: [],
          error: null,
        }),
        user_group_attendance: createThenableQuery({
          data: ['g1', 'g2'].flatMap((group_id) =>
            days.map((date) => ({
              date,
              group_id,
              session_id: null,
              status: 'PRESENT',
            }))
          ),
          error: null,
        }),
        workspace_user_groups_users: createThenableQuery({
          data: [validGroup('g1', ending_date), validGroup('g2')],
          error: null,
        }),
        workspaces: createThenableQuery({ data: { timezone }, error: null }),
      };
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'ws-1',
          permissions: withPermissions(['create_invoices']),
          sbAdmin: { from: vi.fn((table: string) => tables[table]) },
        },
      });

      const { GET } = await import('./route');
      const response = await GET(
        new Request(
          'http://localhost/api?userId=u1&month=2026-08&groupIds=g1&groupIds=g2'
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
      const body = await response.json();

      expect(body.classEndDates).toEqual({ g1: '2026-08-01' });
      expect(body.editableGroupIds).toEqual([]);
      expect(body.scheduledSessionsByGroupId).toEqual({
        g1: ['2026-08-01'],
        g2: days,
      });
      expect(
        body.attendance.map((mark: { date: string; group_id: string }) => [
          mark.group_id,
          mark.date,
        ])
      ).toEqual([['g1', '2026-08-01'], ...days.map((date) => ['g2', date])]);
      expect(mocks.plannedDates).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'Asia/Ho_Chi_Minh' })
      );
    }
  );

  it('links only excluded classes the teacher can read', async () => {
    mocks.readScope.mockResolvedValue(['g1']);
    mocks.plannedDates.mockResolvedValue(
      new Map([
        ['g1', ['2026-08-04']],
        ['g2', ['2026-09-01']],
        ['g3', ['2026-08-05']],
      ])
    );
    const tables: Record<string, unknown> = {
      finance_invoice_user_groups: rows([]),
      user_group_attendance: rows([]),
      workspace_user_groups_users: rows([
        validGroup('g1', '2026-07-31'),
        validGroup('g2', '2026-07-31'),
        validGroup('g3', '2026-07-31'),
      ]),
      workspaces: rows({ timezone: 'Asia/Ho_Chi_Minh' }),
    };
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        user: { id: 'teacher' },
        permissions: withPermissions(['create_invoices', 'update_user_groups']),
        sbAdmin: { from: vi.fn((table: string) => tables[table]) },
      },
    });
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'http://localhost/api?userId=u1&month=2026-08&groupIds=g1&groupIds=g2&groupIds=g3'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );
    const body = await response.json();
    expect(body.classEndDates).toEqual({ g1: '2026-07-31', g3: '2026-07-31' });
    expect(body).toMatchObject({
      editableGroupIds: ['g1'],
      scheduledSessionsByGroupId: { g1: [], g2: [], g3: [] },
    });
  });

  // pending-tuition-class-days.sql has the same days and the same numbers, so the
  // form and the Pending tab agree.
  const webStart = '2025-07-09T17:00:00+00:00';
  it.each([
    ['joined mid-month', 'auto', null, '2025-07-20T02:00:00+00:00', 2],
    [
      'class started mid-month',
      'auto',
      webStart,
      '2025-06-01T17:00:00+00:00',
      4,
    ],
    [
      'both, the later one counts',
      'auto',
      webStart,
      '2025-07-20T02:00:00+00:00',
      2,
    ],
    [
      'joined on the first day',
      'auto',
      webStart,
      '2025-07-09T17:30:00+00:00',
      4,
    ],
    // 21:00 on 10 July in New York is already 11 July in Vietnam.
    [
      'joined in New York',
      'America/New_York',
      null,
      '2025-07-11T01:00:00+00:00',
      4,
    ],
  ])(
    'bills nothing before the first day: %s',
    async (_, timezone, starting_date, created_at, count) => {
      const days = [5, 10, 15, 20, 25].map(
        (day) => `2025-07-${String(day).padStart(2, '0')}`
      );
      mocks.plannedDates.mockResolvedValue(new Map([['g1', days]]));
      const body = await get(
        {
          finance_invoice_user_groups: rows([]),
          user_group_attendance: rows(
            days.map((date) => ({
              date,
              group_id: 'g1',
              session_id: null,
              status: 'PRESENT',
            }))
          ),
          workspace_user_groups_users: rows([
            validGroup('g1', null, starting_date, created_at),
          ]),
          workspaces: rows({ timezone }),
        },
        'userId=u1&month=2025-07&groupIds=g1'
      );

      expect(body.scheduledSessionsByGroupId.g1).toEqual(days.slice(-count));
      expect(body.attendance.map(({ date }: { date: string }) => date)).toEqual(
        days.slice(-count)
      );
    }
  );

  it.each([
    // June is paid in the first two and unpaid in the last, as in the database.
    ['midnight in Vietnam', '2025-06-30T17:00:00+00:00', '2025-07-01'],
    ['00:00 UTC', '2025-07-01T00:00:00+00:00', '2025-07-01'],
    [
      'the evening before in Vietnam',
      '2025-06-30T16:59:00+00:00',
      '2025-06-30',
    ],
  ])(
    'reads an older paid-until date in Vietnam time: %s',
    async (_, valid_until, day) => {
      const body = await get(
        {
          finance_invoice_user_groups: rows([
            {
              user_group_id: 'g1',
              finance_invoices: {
                completed_at: '2025-06-01',
                created_at: '2025-06-01',
                subscription_months: null,
                valid_until,
              },
            },
          ]),
          user_group_attendance: rows([]),
          workspace_user_groups_users: rows([validGroup('g1')]),
          workspaces: rows({ timezone: 'America/New_York' }),
        },
        'userId=u1&month=2025-06&groupIds=g1'
      );

      expect(body.latestInvoices).toEqual([
        { group_id: 'g1', created_at: '2025-06-01', valid_until: day },
      ]);
    }
  );

  it('rejects invalid monthCount before querying subscription context tables', async () => {
    const sbAdmin = {
      from: vi.fn(() => {
        throw new Error('subscription context tables should not be queried');
      }),
    };

    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin,
      },
    });

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/finance/invoices/subscription/context?userId=user-1&month=2026-06&monthCount=13&groupIds=group-1'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'monthCount must be an integer between 1 and 12',
    });
    expect(sbAdmin.from).not.toHaveBeenCalled();
  });
});
