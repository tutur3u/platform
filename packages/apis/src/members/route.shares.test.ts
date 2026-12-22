import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: null as unknown,
  permissions: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => mocks.admin,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-a',
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: vi.fn(),
}));

import { DELETE } from './route';

const MANAGER = '00000000-0000-4000-8000-000000000001';
const MEMBER = 'fedcbafe-dcba-4fed-8cba-fedcbafedcba';
const MEMBER_EMAIL = 'member@example.invalid';
const CREATOR = '00000000-0000-4000-8000-000000000003';
const OTHER = '00000000-0000-4000-8000-000000000002';
const OTHER_EMAIL = 'other@example.invalid';

type Row = Record<string, unknown> & { id?: string };
type Account = { email?: string; email_confirmed_at?: string };

/** Each share table with the joined column that names its workspace. */
const SHARE_TABLES = {
  task_board_shares: 'workspace_boards.ws_id',
  task_shares: 'tasks.task_lists.workspace_boards.ws_id',
  task_plan_shares: 'task_plans.task_plan_workspaces.ws_id',
} as const;
type ShareTable = keyof typeof SHARE_TABLES;
const TABLE_NAMES = Object.keys(SHARE_TABLES) as ShareTable[];

let tables: Record<string, Row[]>;
let account: Account;
let lookupError: { code: string } | null;
let failingDelete: string | null;

const byEmail = (email: string) => ({ shared_with_email: email });
const byUser = (id: string) => ({ shared_with_user_id: id });
const addShare = (
  table: ShareTable,
  id: string,
  recipient: Row,
  wsId = 'ws-a'
) => tables[table]?.push({ id, [SHARE_TABLES[table]]: wsId, ...recipient });
const shareIds = (table: ShareTable) => tables[table]?.map((row) => row.id);

function expectShares(ids: string[]) {
  for (const table of TABLE_NAMES) {
    expect(shareIds(table), table).toEqual(ids);
  }
}

/** Reads and deletes rows of `tables`, applying every filter. */
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let deleting = false;
  let sorted = false;
  let max = Number.POSITIVE_INFINITY;
  const run = () => {
    const matches = (row: Row) => filters.every((filter) => filter(row));
    const rows = tables[table] ?? [];
    let data = rows.filter(matches);
    if (sorted) data.sort((a, b) => ((a.id ?? '') < (b.id ?? '') ? -1 : 1));
    data = data.slice(0, max);
    if (deleting && table === failingDelete) {
      return { data: null, error: new Error('delete failed'), count: 0 };
    }
    if (deleting) tables[table] = rows.filter((row) => !matches(row));
    return { data, error: null, count: data.length };
  };
  const q = {
    select: () => q,
    delete: () => {
      deleting = true;
      return q;
    },
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return q;
    },
    neq: () => q,
    gt: (column: string, value: string) => {
      filters.push((row) => String(row[column]) > value);
      return q;
    },
    // As wide as a pattern can match, so the route has to compare the address.
    ilike: () => q,
    limit: (count: number) => {
      max = count;
      return q;
    },
    order: () => {
      sorted = true;
      return q;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return q;
    },
    single: async () => ({ ...run(), data: run().data?.[0] ?? null }),
    maybeSingle: async () => ({ ...run(), data: run().data?.[0] ?? null }),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(run()).then(resolve),
  };
  return q;
}

const removeMember = vi.fn();
const getUserById = vi.fn(async (id: string) =>
  lookupError
    ? { data: { user: null }, error: lookupError }
    : { data: { user: { id, ...account } }, error: null }
);

function remove(target: { id?: string; email?: string }, actor = MANAGER) {
  return DELETE(
    new NextRequest(
      `https://example.invalid/members?${new URLSearchParams(target)}`,
      { method: 'DELETE' }
    ),
    { params: Promise.resolve({ wsId: 'ws-a' }) },
    { supabase: {} as never, user: { id: actor } }
  );
}

describe('shares after a membership ends', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    account = {
      email: 'Member@Example.invalid',
      email_confirmed_at: '2026-01-01T00:00:00.000Z',
    };
    lookupError = null;
    failingDelete = null;
    tables = {
      workspaces: [{ id: 'ws-a', creator_id: CREATOR, personal: true }],
      workspace_members: [{ ws_id: 'ws-a', user_id: MEMBER }],
      task_board_shares: [],
      task_shares: [],
      task_plan_shares: [],
    };
    for (const table of TABLE_NAMES) {
      addShare(table, 'member-by-email', byEmail(MEMBER_EMAIL));
      addShare(table, 'member-by-id', byUser(MEMBER));
      addShare(table, 'other-by-email', byEmail(OTHER_EMAIL));
      addShare(table, 'other-by-id', byUser(OTHER));
      addShare(table, 'given-by-member', {
        ...byUser(OTHER),
        shared_by_user_id: MEMBER,
      });
      addShare(table, 'member-elsewhere', byUser(MEMBER), 'ws-b');
    }
    removeMember.mockResolvedValue({ data: 'removed', error: null });
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.admin = {
      auth: { admin: { getUserById } },
      from: query,
      rpc: removeMember,
    };
  });

  // Shares for other people, and in another workspace, stay.
  const kept = [
    'other-by-email',
    'other-by-id',
    'given-by-member',
    'member-elsewhere',
  ];
  const all = ['member-by-email', 'member-by-id', ...kept];

  it('ends the shares of a member who leaves', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => true });

    expect((await remove({ id: MEMBER }, MEMBER)).status).toBe(200);
    expectShares(kept);
  });

  it('ends the shares of a member removed by id', async () => {
    expect((await remove({ id: MEMBER })).status).toBe(200);
    expectShares(kept);
    expect(getUserById).toHaveBeenCalledExactlyOnceWith(MEMBER);
  });

  it('ends the email shares of an address removed by email', async () => {
    const response = await remove({ email: ' Member@example.invalid ' });

    expect(response.status).toBe(200);
    expectShares(['member-by-id', ...kept]);
    expect(getUserById).not.toHaveBeenCalled();
    expect(removeMember).not.toHaveBeenCalled();
  });

  it('ends shares for the confirmed email next to another named email', async () => {
    for (const table of TABLE_NAMES) {
      addShare(table, 'named', byEmail('invite@example.invalid'));
    }

    const response = await remove({
      id: MEMBER,
      email: 'invite@example.invalid',
    });

    expect(response.status).toBe(200);
    expectShares(kept);
  });

  it('matches only a confirmed email', async () => {
    account = { email: OTHER_EMAIL };

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expectShares(['member-by-email', ...kept]);
  });

  it('matches a stored address whatever its casing', async () => {
    addShare('task_shares', 'cased', byEmail('MEMBER@example.invalid'));

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds('task_shares')).toEqual(kept);
  });

  it('ends more shares than one page holds', async () => {
    for (let index = 0; index < 250; index += 1) {
      addShare('task_shares', `page-${1000 + index}`, byUser(MEMBER));
    }

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds('task_shares')).toEqual(kept);
  });

  it('keeps a share given again afterwards', async () => {
    expect((await remove({ id: MEMBER })).status).toBe(200);
    for (const table of TABLE_NAMES) {
      addShare(table, 'again', byEmail(MEMBER_EMAIL));
    }

    // Another person's removal leaves the new share alone.
    account = { ...account, email: OTHER_EMAIL };
    expect((await remove({ id: OTHER })).status).toBe(200);
    expectShares(['member-elsewhere', 'again']);
  });

  it('removes nobody when the account lookup fails', async () => {
    lookupError = { code: 'unexpected_failure' };

    expect((await remove({ id: MEMBER })).status).toBe(500);
    expect(removeMember).not.toHaveBeenCalled();
    expectShares(all);
  });

  it('goes on for an id without an account', async () => {
    lookupError = { code: 'user_not_found' };

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expectShares(['member-by-email', ...kept]);
  });

  it.each(TABLE_NAMES)(
    'removes nobody when %s cannot be ended, and a repeat finishes',
    async (table) => {
      mocks.permissions.mockResolvedValue({ withoutPermission: () => true });
      failingDelete = table;

      const response = await remove({ id: MEMBER }, MEMBER);

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({
        message: 'Error deleting workspace member',
      });
      expect(removeMember).not.toHaveBeenCalled();

      failingDelete = null;
      expect((await remove({ id: MEMBER }, MEMBER)).status).toBe(200);
      expect(removeMember).toHaveBeenCalledTimes(1);
      expectShares(kept);
    }
  );

  it.each([
    [
      { data: 'last_manager', error: null },
      409,
      'At least one member must be able to manage members',
    ],
    [
      { data: null, error: new Error('unavailable') },
      500,
      'Error deleting workspace member',
    ],
  ])(
    'says that the shares have ended when the removal then fails',
    async (result, status, reason) => {
      removeMember.mockResolvedValue(result);

      const response = await remove({ id: MEMBER });

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toMatchObject({
        message: `${reason}. Their shares in this workspace have already ended.`,
        shares_ended: true,
      });
      expectShares(kept);
    }
  );

  it('keeps the shares of the workspace creator', async () => {
    for (const table of TABLE_NAMES) {
      addShare(table, 'creator', byUser(CREATOR));
    }
    removeMember.mockResolvedValue({ data: 'creator_protected', error: null });

    const response = await remove({ id: CREATOR });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.not.toHaveProperty('shares_ended');
    expectShares([...all, 'creator']);
  });

  it('keeps the shares of a non-member who asks to leave', async () => {
    tables.workspace_members = [];
    removeMember.mockResolvedValue({ data: 'forbidden', error: null });

    expect((await remove({ id: MEMBER }, MEMBER)).status).toBe(403);
    expectShares(all);
  });
});
