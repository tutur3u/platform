import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = '00000000-0000-0000-0000-000000000000';
const BOARD = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const STAFF = {
  id: 'user-1',
  email: 'an@tuturuuu.com',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: {},
  identities: [{ provider: 'email', identity_data: {} }],
};

const mocks = vi.hoisted(() => ({
  session: { id: 'user-1' } as { id: string; email?: string } | null,
  authUser: null as unknown,
  authLookups: [] as string[],
  membership: { ok: true } as { ok: boolean; error?: string },
  membershipChecks: [] as unknown[],
  board: { data: null as unknown, error: null as unknown },
  tasks: { data: [] as unknown[], error: null as unknown },
  calls: [] as [string, string, string, unknown][],
  adminOptions: [] as unknown[],
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: null,
    user: mocks.session,
  }),
}));

vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: async (_admin: unknown, id: string) => {
    mocks.authLookups.push(id);
    return mocks.authUser;
  },
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async (args: {
    requiredType: string;
    userId: string;
    wsId: string;
  }) => {
    mocks.membershipChecks.push({
      requiredType: args.requiredType,
      userId: args.userId,
      wsId: args.wsId,
    });
    return mocks.membership;
  },
}));

type Row = Record<string, unknown>;

/** A column of a row, following one embedded relation ("list.status"). */
function field(row: Row, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object' ? (value as Row)[key] : undefined,
      row
    );
}

// The admin client as a small in-memory PostgREST: every filter, order and
// limit the route sends is recorded and applied to the task rows, so a filter
// that is missing from the query lets its rows take places under the limit.
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async (options: unknown) => {
    mocks.adminOptions.push(options);
    return {
      from(table: string) {
        const keep: ((row: Row) => boolean)[] = [];
        const orders: [string, boolean][] = [];
        const builder = {
          select: (columns: string) => {
            mocks.calls.push([table, 'select', columns, undefined]);
            return builder;
          },
          eq: (column: string, value: unknown) => {
            mocks.calls.push([table, 'eq', column, value]);
            keep.push((row) => field(row, column) === value);
            return builder;
          },
          in: (column: string, values: unknown[]) => {
            mocks.calls.push([table, 'in', column, values]);
            keep.push((row) => values.includes(field(row, column)));
            return builder;
          },
          is: (column: string, value: unknown) => {
            mocks.calls.push([table, 'is', column, value]);
            keep.push((row) => (field(row, column) ?? null) === value);
            return builder;
          },
          not: (column: string, operator: string, value: unknown) => {
            mocks.calls.push([table, `not ${operator}`, column, value]);
            keep.push((row) => (field(row, column) ?? null) !== value);
            return builder;
          },
          order: (column: string, options: { ascending: boolean }) => {
            mocks.calls.push([table, 'order', column, options]);
            orders.push([column, options.ascending]);
            return builder;
          },
          limit: async (count: number) => {
            mocks.calls.push([table, 'limit', '', count]);
            if (mocks.tasks.error)
              return { data: null, error: mocks.tasks.error };
            const rows = (mocks.tasks.data as Row[])
              .filter((row) => keep.every((test) => test(row)))
              .sort((a, b) => {
                for (const [column, ascending] of orders) {
                  const x = String(field(a, column));
                  const y = String(field(b, column));
                  if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
                }
                return 0;
              });
            return { data: rows.slice(0, count), error: null };
          },
          maybeSingle: async () => mocks.board,
        };
        return builder;
      },
    };
  },
}));

const { GET } = await import('./route');
const { DAY_PLAN_ROW_LIMIT, DAY_PLAN_TASK_SELECT } =
  await import('@/lib/roadmap-day-plan');

const TASK_ID = '11111111-2222-4333-8444-555555555555';

/** A task row as the select returns it, on an open stage list of the board. */
function row(overrides: Row = {}, list: Row = {}, id = TASK_ID): Row {
  return {
    id,
    name: '3. Mail search filters',
    display_number: 422,
    start_date: '2026-12-06T17:00:00Z',
    end_date: '2026-12-07T10:00:00Z',
    completed_at: null,
    closed_at: null,
    deleted_at: null,
    list: {
      board_id: BOARD,
      status: 'not_started',
      deleted: false,
      archived: false,
      ...list,
    },
    assignees: [{ user: { display_name: 'Bảo' } }],
    ...overrides,
  };
}

const call = () =>
  GET(new NextRequest('https://tuturuuu.com/api/v1/roadmap/day-plan'));

beforeEach(() => {
  vi.stubEnv('ROADMAP_DAY_PLAN_BOARD_ID', BOARD);
  mocks.session = { id: 'user-1' };
  mocks.authUser = STAFF;
  mocks.authLookups = [];
  mocks.membership = { ok: true };
  mocks.membershipChecks = [];
  mocks.board = {
    data: {
      id: BOARD,
      ticket_prefix: 'DP',
      archived_at: null,
      deleted_at: null,
    },
    error: null,
  };
  mocks.tasks = { data: [], error: null };
  mocks.calls = [];
  mocks.adminOptions = [];
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/v1/roadmap/day-plan', () => {
  it('answers 401 without a session, before any read', async () => {
    mocks.session = null;
    const response = await call();
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.authLookups).toEqual([]);
    expect(mocks.calls).toEqual([]);
  });

  it('answers 403 to anyone but a confirmed @tuturuuu.com account, before any read', async () => {
    for (const authUser of [
      null,
      { ...STAFF, email: 'an@gmail.com' },
      { ...STAFF, email: 'an@xwf.tuturuuu.com' },
      { ...STAFF, email: 'an@tuturuuu.com.evil.com' },
      { ...STAFF, email_confirmed_at: null },
      { ...STAFF, app_metadata: { qa_test: true } },
      { ...STAFF, banned_until: '2999-01-01T00:00:00Z' },
    ]) {
      mocks.authUser = authUser;
      expect((await call()).status).toBe(403);
    }
    expect(mocks.authLookups.every((id) => id === 'user-1')).toBe(true);
    expect(mocks.calls).toEqual([]);
  });

  it('requires Tuturuuu workspace membership on top of the staff email', async () => {
    for (const error of ['membership_missing', 'membership_type_mismatch']) {
      mocks.membership = { ok: false, error };
      expect((await call()).status).toBe(403);
    }
    expect(mocks.membershipChecks).toContainEqual({
      requiredType: 'MEMBER',
      userId: 'user-1',
      wsId: ROOT,
    });
    expect(mocks.calls).toEqual([]);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.membership = { ok: false, error: 'membership_lookup_failed' };
    expect((await call()).status).toBe(500);
    spy.mockRestore();
    expect(mocks.calls).toEqual([]);
  });

  it('checks membership only after the email rule passes', async () => {
    mocks.authUser = { ...STAFF, email: 'an@gmail.com' };
    expect((await call()).status).toBe(403);
    expect(mocks.membershipChecks).toEqual([]);
  });

  it('reads the email from the Auth record, not the session', async () => {
    mocks.session = { id: 'user-1', email: 'an@tuturuuu.com' };
    mocks.authUser = { ...STAFF, email: 'an@gmail.com' };
    expect((await call()).status).toBe(403);
    expect(mocks.calls).toEqual([]);
  });

  it('decides access before it looks at the configuration', async () => {
    vi.stubEnv('ROADMAP_DAY_PLAN_BOARD_ID', '');
    mocks.session = null;
    expect((await call()).status).toBe(401);
    mocks.session = { id: 'user-1' };
    mocks.authUser = { ...STAFF, email: 'an@gmail.com' };
    expect((await call()).status).toBe(403);
    mocks.authUser = STAFF;
    mocks.membership = { ok: false, error: 'membership_missing' };
    expect((await call()).status).toBe(403);
    mocks.membership = { ok: true };
    expect((await call()).status).toBe(503);
    expect(mocks.calls).toEqual([]);
  });

  it('stays closed to staff until a board is configured', async () => {
    vi.stubEnv('ROADMAP_DAY_PLAN_BOARD_ID', 'not-a-uuid');
    expect((await call()).status).toBe(503);
    expect(mocks.calls).toEqual([]);
  });

  it('reads only the configured board of the Tuturuuu workspace', async () => {
    mocks.board = { data: null, error: null };
    expect((await call()).status).toBe(404);
    expect(mocks.calls).toEqual([
      [
        'workspace_boards',
        'select',
        'id, ticket_prefix, archived_at, deleted_at',
        undefined,
      ],
      ['workspace_boards', 'eq', 'id', BOARD],
      ['workspace_boards', 'eq', 'ws_id', ROOT],
    ]);
    expect(mocks.adminOptions).toEqual([{ noCookie: true }]);
  });

  it('hides an archived or deleted board', async () => {
    for (const change of [{ archived_at: 'x' }, { deleted_at: 'x' }]) {
      mocks.board = {
        data: {
          id: BOARD,
          ticket_prefix: 'DP',
          archived_at: null,
          deleted_at: null,
          ...change,
        },
        error: null,
      };
      expect((await call()).status).toBe(404);
    }
  });

  it('reads only live, open, dated tasks of the stage lists of that board', async () => {
    expect((await call()).status).toBe(200);
    expect(mocks.adminOptions).toEqual([{ noCookie: true }]);
    expect(mocks.calls.filter(([table]) => table === 'tasks')).toEqual([
      ['tasks', 'select', DAY_PLAN_TASK_SELECT, undefined],
      ['tasks', 'eq', 'list.board_id', BOARD],
      [
        'tasks',
        'in',
        'list.status',
        ['not_started', 'active', 'review', 'done'],
      ],
      ['tasks', 'not is', 'list.deleted', true],
      ['tasks', 'not is', 'list.archived', true],
      ['tasks', 'is', 'deleted_at', null],
      ['tasks', 'is', 'closed_at', null],
      ['tasks', 'not is', 'start_date', null],
      ['tasks', 'order', 'start_date', { ascending: false }],
      ['tasks', 'order', 'id', { ascending: false }],
      ['tasks', 'limit', '', DAY_PLAN_ROW_LIMIT],
    ]);
    expect(DAY_PLAN_ROW_LIMIT).toBe(1000);
  });

  it('never ships, or counts under the limit, a documents, closed, archived or deleted list', async () => {
    const hidden = [
      { status: 'documents' },
      { status: 'closed' },
      { archived: true },
      { deleted: true },
    ];
    // A full limit of hidden rows on a later day than the one live request.
    const rows = Array.from({ length: DAY_PLAN_ROW_LIMIT }, (_, index) =>
      row(
        {
          name: `Hidden ${index}`,
          start_date: '2026-12-08T17:00:00Z',
        },
        hidden[index % hidden.length],
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
      )
    );
    mocks.tasks = { data: [...rows, row()], error: null };
    const response = await call();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.map((item: { title: string }) => item.title)).toEqual([
      '3. Mail search filters',
    ]);
  });

  it('cuts a full limit at a stable task, not at random within a day', async () => {
    const day = Array.from({ length: DAY_PLAN_ROW_LIMIT + 1 }, (_, index) =>
      row(
        { name: `${index}. Request` },
        {},
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
      )
    );
    const titles = async (rows: Row[]) => {
      mocks.tasks = { data: rows, error: null };
      const body = await (await call()).json();
      return (body.items as { title: string }[])
        .map((item) => item.title)
        .sort();
    };
    const forward = await titles(day);
    expect(forward).toHaveLength(DAY_PLAN_ROW_LIMIT);
    expect(forward).not.toContain('0. Request');
    expect(await titles([...day].reverse())).toEqual(forward);
  });

  it('returns only shaped public items, uncached', async () => {
    mocks.tasks = {
      data: [
        row({
          description: 'private description',
          creator_id: 'user-9',
          assignees: [{ user: { display_name: 'Bảo', id: 'user-1' } }],
        }),
      ],
      error: null,
    };
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items).toEqual([
      {
        date: '2026-12-07',
        title: '3. Mail search filters',
        owner: { name: 'Bảo', initials: 'B' },
        status: 'planned',
        progress: 0,
        due: '2026-12-07T10:00:00.000Z',
        key: 'DP-422',
        url: 'https://tuturuuu.com/tasks/internal/tasks/11111111-2222-4333-8444-555555555555',
      },
    ]);
    for (const value of ['private description', 'user-9', 'user-1', BOARD])
      expect(JSON.stringify(body)).not.toContain(value);
  });

  it('fails closed on a read error', async () => {
    mocks.tasks = { data: [], error: new Error('boom') };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call()).status).toBe(500);
    spy.mockRestore();
  });
});
