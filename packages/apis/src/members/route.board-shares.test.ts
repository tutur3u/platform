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
const OTHER = '00000000-0000-4000-8000-000000000002';
const OTHER_EMAIL = 'other@example.invalid';

type Row = Record<string, unknown>;
type Account = { email?: string; email_confirmed_at?: string };

let tables: Record<string, Row[]>;
let account: Account;
let lookupError: { code: string } | null;
let shareDeleteError: Error | null;

const share = (id: string, recipient: Row, board_id = 'board-a') => ({
  id,
  board_id,
  ...recipient,
});
const byEmail = (email: string) => ({ shared_with_email: email });
const byUser = (id: string) => ({ shared_with_user_id: id });
const shareIds = () => tables.task_board_shares?.map((row) => row.id);

/** Reads and deletes rows of `tables`, applying every filter. */
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let deleting = false;
  const run = () => {
    const matches = (row: Row) => filters.every((filter) => filter(row));
    const rows = tables[table] ?? [];
    const data = rows.filter(matches);
    if (deleting && table === 'task_board_shares' && shareDeleteError) {
      return { data: null, error: shareDeleteError, count: 0 };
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
    ilike: () => q,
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

describe('board shares after a membership ends', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    account = {
      email: 'Member@Example.invalid',
      email_confirmed_at: '2026-01-01T00:00:00.000Z',
    };
    lookupError = null;
    shareDeleteError = null;
    tables = {
      workspaces: [{ id: 'ws-a', personal: true }],
      workspace_boards: [
        { id: 'board-a', ws_id: 'ws-a' },
        { id: 'board-b', ws_id: 'ws-b' },
      ],
      task_board_shares: [
        share('member-by-email', byEmail(MEMBER_EMAIL)),
        share('member-by-id', byUser(MEMBER)),
        share('other-by-email', byEmail(OTHER_EMAIL)),
        share('other-by-id', byUser(OTHER)),
        share('member-elsewhere', byEmail(MEMBER_EMAIL), 'board-b'),
      ],
    };
    removeMember.mockResolvedValue({ data: 'removed', error: null });
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.admin = {
      auth: { admin: { getUserById } },
      from: query,
      rpc: removeMember,
    };
  });

  // Shares for other people, and on another workspace's boards, stay.
  const kept = ['other-by-email', 'other-by-id', 'member-elsewhere'];

  it('ends the shares of a member who leaves', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => true });

    expect((await remove({ id: MEMBER }, MEMBER)).status).toBe(200);
    expect(shareIds()).toEqual(kept);
  });

  it('ends the shares of a member removed by id', async () => {
    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds()).toEqual(kept);
    expect(getUserById).toHaveBeenCalledExactlyOnceWith(MEMBER);
  });

  it('ends the email shares of an address removed by email', async () => {
    const response = await remove({ email: ' Member@example.invalid ' });

    expect(response.status).toBe(200);
    expect(shareIds()).toEqual(['member-by-id', ...kept]);
    expect(getUserById).not.toHaveBeenCalled();
  });

  it('ends shares for the confirmed email next to another named email', async () => {
    tables.task_board_shares?.push(
      share('named', byEmail('invite@example.invalid'))
    );

    const response = await remove({
      id: MEMBER,
      email: 'invite@example.invalid',
    });

    expect(response.status).toBe(200);
    expect(shareIds()).toEqual(kept);
  });

  it('matches only a confirmed email', async () => {
    account = { email: OTHER_EMAIL };

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds()).toEqual(['member-by-email', ...kept]);
  });

  it('keeps a share given again afterwards', async () => {
    expect((await remove({ id: MEMBER })).status).toBe(200);
    tables.task_board_shares?.push(share('again', byEmail(MEMBER_EMAIL)));

    // Another person's removal leaves the new share alone.
    account = { ...account, email: OTHER_EMAIL };
    expect((await remove({ id: OTHER })).status).toBe(200);
    expect(shareIds()).toEqual(['member-elsewhere', 'again']);
  });

  it('removes nobody when the account lookup fails', async () => {
    lookupError = { code: 'unexpected_failure' };

    expect((await remove({ id: MEMBER })).status).toBe(500);
    expect(removeMember).not.toHaveBeenCalled();
    expect(shareIds()).toHaveLength(5);
  });

  it('goes on for an id without an account', async () => {
    lookupError = { code: 'user_not_found' };

    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds()).toEqual(['member-by-email', ...kept]);
  });

  it('does not report success when the shares cannot be ended', async () => {
    shareDeleteError = new Error('share delete failed');

    const response = await remove({ id: MEMBER });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      message: 'Error deleting workspace member',
    });
    // A manager can send the same removal again to finish the clean-up.
    shareDeleteError = null;
    removeMember.mockResolvedValue({ data: 'not_found', error: null });
    expect((await remove({ id: MEMBER })).status).toBe(200);
    expect(shareIds()).toEqual(kept);
  });

  it('keeps every share when the removal is refused', async () => {
    removeMember.mockResolvedValue({ data: 'last_manager', error: null });

    expect((await remove({ id: MEMBER })).status).toBe(409);
    expect(shareIds()).toHaveLength(5);
  });
});
