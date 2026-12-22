// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  filterReadableTasks,
  loadTaskBoardReadAccess,
} from '../workspace-task-read-access';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
const MEMBER_WS_ID = '22222222-2222-4222-8222-222222222222';
const PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';
const EMAIL = 'reader@example.com';
const NOW = '2026-12-01T00:00:00.000Z';

const WORKSPACES: Record<string, { personal: boolean; creator_id: string }> = {
  [MEMBER_WS_ID]: { personal: false, creator_id: OTHER_USER_ID },
  [PERSONAL_WS_ID]: { personal: true, creator_id: USER_ID },
  [OTHER_PERSONAL_WS_ID]: { personal: true, creator_id: OTHER_USER_ID },
  [FORMER_WS_ID]: { personal: false, creator_id: OTHER_USER_ID },
};
const MEMBER_OF = [MEMBER_WS_ID, OTHER_PERSONAL_WS_ID];

type Share = {
  board_id: string;
  permission: 'view' | 'edit';
  shared_with_user_id?: string;
  shared_with_email?: string;
  board_deleted_at?: string;
};

type Store = {
  shares?: Share[];
  account?: { email?: string; email_confirmed_at?: string };
  failOn?: 'workspace_members' | 'task_board_shares' | 'auth';
};

const LOOKUP_ERROR = { message: 'lookup failed' };

function createStore({ shares = [], account, failOn }: Store = {}) {
  const readShares = () => {
    let boardIds: string[] = [];
    let live = false;
    const query = {
      select: () => query,
      in: (_column: string, ids: string[]) => {
        boardIds = ids;
        return query;
      },
      is: (column: string, value: null) => {
        live = column === 'workspace_boards.deleted_at' && value === null;
        return query;
      },
      eq: async (
        column: 'shared_with_user_id' | 'shared_with_email',
        value: string
      ) =>
        failOn === 'task_board_shares'
          ? { data: null, error: LOOKUP_ERROR }
          : {
              data: shares.filter(
                (share) =>
                  share[column] === value &&
                  boardIds.includes(share.board_id) &&
                  !(live && share.board_deleted_at)
              ),
              error: null,
            },
    };
    return query;
  };

  const from = vi.fn((table: string) => {
    if (table === 'task_board_shares') return readShares();
    const filters: Record<string, string> = {};
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (column: string, value: string) => {
        filters[column] = value;
        return query;
      },
      maybeSingle: async () => {
        if (table === 'workspaces') {
          return { data: WORKSPACES[filters.id ?? ''] ?? null, error: null };
        }
        if (failOn === table) return { data: null, error: LOOKUP_ERROR };
        return {
          data: MEMBER_OF.includes(filters.ws_id ?? '')
            ? { user_id: USER_ID }
            : null,
          error: null,
        };
      },
    };
    return query;
  });
  const getUserById = vi.fn(async (id: string) =>
    failOn === 'auth'
      ? { data: { user: null }, error: LOOKUP_ERROR }
      : { data: { user: { id, ...account } }, error: null }
  );
  const client = { auth: { admin: { getUserById } }, from } as never;
  const readsOf = (table: string) =>
    from.mock.calls.filter(([name]) => name === table).length;
  return { client, from, getUserById, readsOf };
}

const board = (id: string, ws_id: string) => ({ id, ws_id });

const row = (id: string, wsId?: string) => ({
  id,
  board: wsId ? board(`board-${id}`, wsId) : null,
});

describe('filterReadableTasks', () => {
  it('keeps the rows of readable workspaces and shared boards in order', async () => {
    const { client } = createStore({
      shares: [
        {
          board_id: 'board-shared',
          permission: 'view',
          shared_with_user_id: USER_ID,
        },
      ],
    });

    const rows = await filterReadableTasks(
      client,
      USER_ID,
      [
        row('former', FORMER_WS_ID),
        row('member', MEMBER_WS_ID),
        row('shared', FORMER_WS_ID),
        row('other-personal', OTHER_PERSONAL_WS_ID),
        row('no-board'),
        row('own-personal', PERSONAL_WS_ID),
        row('member-again', MEMBER_WS_ID),
      ],
      (item) => item.board
    );

    expect(rows.map((item) => [item.row.id, item.access])).toEqual([
      ['member', 'workspace'],
      ['shared', 'view'],
      ['own-personal', 'workspace'],
      ['member-again', 'workspace'],
    ]);
  });

  it('checks each workspace once and reads nothing without rows', async () => {
    const { client, from, getUserById, readsOf } = createStore();

    await filterReadableTasks(client, USER_ID, [], () => null);
    expect(from).not.toHaveBeenCalled();

    await filterReadableTasks(
      client,
      USER_ID,
      [row('a', MEMBER_WS_ID), row('b', MEMBER_WS_ID)],
      (item) => item.board
    );
    expect(readsOf('workspaces')).toBe(1);
    expect(readsOf('workspace_members')).toBe(1);
    // Shares matter only for boards the workspace rule leaves out.
    expect(readsOf('task_board_shares')).toBe(0);
    expect(getUserById).not.toHaveBeenCalled();
  });
});

describe('loadTaskBoardReadAccess', () => {
  const confirmed = { email: EMAIL, email_confirmed_at: NOW };
  const share = (overrides: Partial<Share> = {}): Share => ({
    board_id: 'board-1',
    permission: 'view',
    ...overrides,
  });
  const byUser = { shared_with_user_id: USER_ID };
  const byEmail = { shared_with_email: EMAIL };

  async function accessTo(wsId: string, store: Store) {
    const { client } = createStore(store);
    const access = await loadTaskBoardReadAccess(client, USER_ID, [
      board('board-1', wsId),
    ]);
    return access.get('board-1');
  }

  it.each<[string, string, string | undefined, Store]>([
    ['a view share', FORMER_WS_ID, 'view', { shares: [share(byUser)] }],
    [
      'an edit share',
      FORMER_WS_ID,
      'edit',
      { shares: [share({ ...byUser, permission: 'edit' })] },
    ],
    [
      'the stronger of two shares, whichever comes first',
      FORMER_WS_ID,
      'edit',
      {
        account: confirmed,
        shares: [share({ ...byUser, permission: 'edit' }), share(byEmail)],
      },
    ],
    [
      'an email-only share to the confirmed email in any letter case',
      FORMER_WS_ID,
      'view',
      {
        account: { ...confirmed, email: 'Reader@Example.com' },
        shares: [share(byEmail)],
      },
    ],
    [
      'an email-only share to an unconfirmed email',
      FORMER_WS_ID,
      undefined,
      { account: { email: EMAIL }, shares: [share(byEmail)] },
    ],
    ['a removed share', FORMER_WS_ID, undefined, { shares: [] }],
    [
      'a share on a deleted board',
      FORMER_WS_ID,
      undefined,
      { shares: [share({ ...byUser, board_deleted_at: NOW })] },
    ],
    [
      "another person's share",
      FORMER_WS_ID,
      undefined,
      { shares: [share({ shared_with_user_id: OTHER_USER_ID })] },
    ],
    [
      'a share on another board',
      FORMER_WS_ID,
      undefined,
      { shares: [share({ ...byUser, board_id: 'board-2' })] },
    ],
    [
      "a shared board in someone else's personal workspace",
      OTHER_PERSONAL_WS_ID,
      'edit',
      { shares: [share({ ...byUser, permission: 'edit' })] },
    ],
    [
      "a member row in someone else's personal workspace",
      OTHER_PERSONAL_WS_ID,
      undefined,
      { shares: [] },
    ],
    [
      'a workspace member with a view share',
      MEMBER_WS_ID,
      'workspace',
      { shares: [share(byUser)] },
    ],
  ])('reads %s', async (_label, wsId, expected, store) => {
    expect(await accessTo(wsId, store)).toBe(expected);
  });

  it.each(['workspace_members', 'task_board_shares', 'auth'] as const)(
    'throws when the %s lookup fails',
    async (failOn) => {
      await expect(accessTo(FORMER_WS_ID, { failOn })).rejects.toBeDefined();
    }
  );
});
