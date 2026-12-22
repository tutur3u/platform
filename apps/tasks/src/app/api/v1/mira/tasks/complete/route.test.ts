import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTaskListAccessClient,
  type StoredAuthUser,
  type StoredBoardShare,
  type StoredTaskList,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_WS_ID = '88888888-8888-4888-8888-888888888888';
const GUEST_WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';
const EMAIL = 'caller@example.com';
const CONFIRMED = '2026-01-01T00:00:00.000Z';

// The caller is a member of one workspace, a guest of another, and holds a
// legacy member row in another user's personal workspace. They have none in the
// former workspace.
const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: MEMBER_WS_ID, personal: false, creator_id: OTHER_USER_ID },
    { id: GUEST_WS_ID, personal: false, creator_id: OTHER_USER_ID },
    { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: OTHER_PERSONAL_WS_ID, personal: true, creator_id: OTHER_USER_ID },
    { id: FORMER_WS_ID, personal: false, creator_id: OTHER_USER_ID },
  ],
  members: [
    { ws_id: MEMBER_WS_ID, user_id: USER_ID, type: 'MEMBER' },
    { ws_id: OWN_PERSONAL_WS_ID, user_id: USER_ID, type: 'MEMBER' },
    { ws_id: GUEST_WS_ID, user_id: USER_ID, type: 'GUEST' },
    { ws_id: OTHER_PERSONAL_WS_ID, user_id: USER_ID, type: 'MEMBER' },
    { ws_id: FORMER_WS_ID, user_id: OTHER_USER_ID },
  ],
};

const boardIn = (wsId: string): StoredTaskList[] => {
  const board = { id: 'board-1', name: 'Board', ws_id: wsId };
  return [
    { id: 'list-active', name: 'Doing', status: 'active', board },
    { id: 'list-done', name: 'Done', status: 'done', board },
  ];
};

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const adminRpc = vi.fn();
  const insertStats = vi.fn();
  const from = vi.fn((table: string) => {
    if (table === 'mira_pets') {
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { level: 1 }, error: null }),
          }),
        }),
      };
    }
    if (table === 'mira_daily_stats') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        insert: async (values: unknown) => {
          insertStats(values);
          return { error: null };
        },
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });
  return {
    admin: null as unknown,
    adminRpc,
    getPermissions: vi.fn(),
    insertStats,
    resolveAuthenticatedSessionUser: vi.fn(),
    rpc,
    supabase: { from, rpc },
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
  createClient: vi.fn(() => Promise.resolve(mocks.supabase)),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: unknown[]) => mocks.getPermissions(...args),
  // The membership read the edit policy makes, answered from the store.
  verifyWorkspaceMembershipType: async (input: {
    userId: string;
    wsId: string;
  }) => ({
    ok: STORE.members.some(
      (member) =>
        member.ws_id === input.wsId &&
        member.user_id === input.userId &&
        member.type === 'MEMBER'
    ),
  }),
}));

function grantManageProjects(granted: boolean) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      granted && permission === 'manage_projects',
  });
}

async function completeTask(taskId = TASK_ID) {
  const { POST } = await import('./route');
  return POST(
    new Request('http://localhost/api/v1/mira/tasks/complete', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId }),
    })
  );
}

/** Arranges the task's board and the caller's relation to its workspace. */
function arrange(
  store: WorkspaceAccessStore,
  lists: StoredTaskList[],
  listsError: { message: string } | null = null
) {
  mocks.admin = Object.assign(
    createTaskListAccessClient(store, lists, listsError),
    { rpc: mocks.adminRpc }
  );
}

function expectNothingWritten() {
  expect(mocks.adminRpc).not.toHaveBeenCalled();
  expect(mocks.insertStats).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalledWith(
    'award_mira_xp',
    expect.anything()
  );
}

describe('POST /api/v1/mira/tasks/complete', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: USER_ID },
      supabase: mocks.supabase,
    });
    mocks.adminRpc.mockReturnValue({
      maybeSingle: async () => ({ data: { id: TASK_ID }, error: null }),
    });
    grantManageProjects(true);
    // The task is assigned to the caller in every case below.
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'get_user_accessible_tasks'
        ? {
            data: [
              {
                task_id: TASK_ID,
                task_name: 'Assigned task',
                task_description: null,
                task_priority: 'normal',
                task_end_date: null,
                task_list_id: 'list-active',
              },
            ],
            error: null,
          }
        : { data: { level: 1 }, error: null }
    );
  });

  it.each([
    ['their own personal workspace', OWN_PERSONAL_WS_ID],
    ['a workspace where they manage projects', MEMBER_WS_ID],
  ])('completes an assigned task in %s', async (_label, wsId) => {
    arrange(STORE, boardIn(wsId));

    const response = await completeTask();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      task: { id: TASK_ID, list_name: 'Doing', ws_id: wsId },
      xp_earned: 10,
    });
    expect(mocks.adminRpc).toHaveBeenCalledExactlyOnceWith(
      'update_task_fields_with_actor',
      {
        p_task_id: TASK_ID,
        p_task_updates: { list_id: 'list-done' },
        p_actor_user_id: USER_ID,
        p_require_active: true,
      }
    );
  });

  it.each([
    ['a workspace the caller has left', FORMER_WS_ID],
    ["another user's personal workspace", OTHER_PERSONAL_WS_ID],
  ])('answers 404 for an assigned task in %s', async (_label, wsId) => {
    arrange(STORE, boardIn(wsId));

    const response = await completeTask();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found or you do not have access',
    });
    expectNothingWritten();
  });

  it('answers the same 404 for a task that is not in the list', async () => {
    arrange(STORE, boardIn(GUEST_WS_ID));

    const response = await completeTask('99999999-9999-4999-8999-999999999999');

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found or you do not have access',
    });
    expectNothingWritten();
  });

  it('answers 403 to a member who may not manage projects', async () => {
    grantManageProjects(false);
    arrange(STORE, boardIn(MEMBER_WS_ID));

    expect((await completeTask()).status).toBe(403);
    expectNothingWritten();
  });

  it('answers 403 to a workspace guest without an edit share', async () => {
    arrange(STORE, boardIn(GUEST_WS_ID));

    expect((await completeTask()).status).toBe(403);
    expectNothingWritten();
  });

  it.each([MEMBER_WS_ID, GUEST_WS_ID])(
    'accepts an edit share in place of the workspace permission (%s)',
    async (wsId) => {
      grantManageProjects(false);
      arrange(
        {
          ...STORE,
          shares: [
            {
              board_id: 'board-1',
              permission: 'edit',
              shared_with_user_id: USER_ID,
            },
          ],
        },
        boardIn(wsId)
      );

      expect((await completeTask()).status).toBe(200);
      expect(mocks.adminRpc).toHaveBeenCalledTimes(1);
    }
  );

  it('answers 500 when the permission lookup fails', async () => {
    mocks.getPermissions.mockResolvedValue(null);
    arrange(STORE, boardIn(MEMBER_WS_ID));

    expect((await completeTask()).status).toBe(500);
    expectNothingWritten();
  });

  it('does not move the task to an archived list', async () => {
    const [active, done] = boardIn(MEMBER_WS_ID);
    arrange(STORE, [
      active as StoredTaskList,
      { ...(done as StoredTaskList), archived: true },
    ]);

    expect((await completeTask()).status).toBe(200);
    expect(mocks.adminRpc).toHaveBeenCalledExactlyOnceWith(
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: { completed_at: expect.any(String) },
      })
    );
  });

  it('answers 500 without writing when a lookup fails', async () => {
    arrange({ ...STORE, failOn: 'workspace_members' }, boardIn(GUEST_WS_ID));
    expect((await completeTask()).status).toBe(500);

    arrange(STORE, boardIn(GUEST_WS_ID), { message: 'lookup failed' });
    expect((await completeTask()).status).toBe(500);

    expectNothingWritten();
  });

  // The caller is outside the workspace of each board below.
  describe('a board shared with the caller', () => {
    const shared = (
      share: Partial<StoredBoardShare>,
      account: Partial<StoredAuthUser> = {}
    ): WorkspaceAccessStore => ({
      ...STORE,
      shares: [{ board_id: 'board-1', permission: 'edit', ...share }],
      authUsers: [
        {
          id: USER_ID,
          email: EMAIL,
          email_confirmed_at: CONFIRMED,
          ...account,
        },
      ],
    });

    it.each([
      ['by user id', FORMER_WS_ID, { shared_with_user_id: USER_ID }],
      ['by confirmed email', FORMER_WS_ID, { shared_with_email: EMAIL }],
      [
        "in someone else's personal workspace",
        OTHER_PERSONAL_WS_ID,
        { shared_with_user_id: USER_ID },
      ],
    ])('completes a task shared for editing %s', async (_label, ws, share) => {
      arrange(shared(share), boardIn(ws));

      expect((await completeTask()).status).toBe(200);
      expect(mocks.adminRpc).toHaveBeenCalledTimes(1);
    });

    it('answers 403 with a view share', async () => {
      arrange(
        shared({ permission: 'view', shared_with_user_id: USER_ID }),
        boardIn(FORMER_WS_ID)
      );

      expect((await completeTask()).status).toBe(403);
      expectNothingWritten();
    });

    it.each([
      [
        'the email is not confirmed',
        shared({ shared_with_email: EMAIL }, { email_confirmed_at: undefined }),
      ],
      [
        'the board was deleted',
        shared({ shared_with_user_id: USER_ID, board_deleted_at: CONFIRMED }),
      ],
      [
        'the share is for another person',
        shared({ shared_with_user_id: OTHER_USER_ID }),
      ],
      ['the share was removed', { ...STORE, shares: [] }],
    ])('answers 404 when %s', async (_label, store) => {
      arrange(store, boardIn(FORMER_WS_ID));

      expect((await completeTask()).status).toBe(404);
      expectNothingWritten();
    });
  });

  it('awards nothing when the task is no longer active', async () => {
    arrange(STORE, boardIn(MEMBER_WS_ID));
    mocks.adminRpc.mockReturnValue({
      maybeSingle: async () => ({ data: null, error: null }),
    });

    expect((await completeTask()).status).toBe(404);
    expect(mocks.insertStats).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      'award_mira_xp',
      expect.anything()
    );
  });
});
