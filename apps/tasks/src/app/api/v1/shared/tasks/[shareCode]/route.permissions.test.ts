import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  boardShares: [] as Array<{ permission: 'view' | 'edit' }>,
  canManage: false,
  list: {} as Record<string, unknown>,
  permissionsKnown: true,
  isMember: false,
  link: {} as Record<string, unknown>,
  shares: [] as Array<Record<string, unknown>>,
  task: {} as Record<string, unknown>,
  trashedMeanwhile: false,
  updates: [] as Array<Record<string, unknown>>,
}));

const USER = 'person';
const MAILBOX = 'person@example.com';

/** Filters the shares like the database; the other tables hold one row. */
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const result = () => {
    if (table === 'task_shares')
      return (
        state.shares.find((row) => filters.every((test) => test(row))) ?? null
      );
    if (table === 'task_share_links') return state.link;
    if (table === 'tasks') return state.task;
    if (table === 'task_lists') return state.list;
    return null;
  };
  const builder = {
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    gte: () => builder,
    ilike: (column: string, value: string) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    insert: async () => ({ error: null }),
    maybeSingle: async () => ({ data: result(), error: null }),
    order: () => builder,
    select: () => builder,
    single: async () => ({ data: result(), error: null }),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: [], error: null }),
  };
  return builder;
}

/** Records the task changes; the other functions return no rows. */
function rpc(name: string, args: Row) {
  if (name !== 'update_task_fields_with_actor')
    return Promise.resolve({ data: [], error: null });
  return {
    maybeSingle: async () => {
      if (state.trashedMeanwhile) return { data: null, error: null };
      state.updates.push(args);
      return { data: { id: args.p_task_id }, error: null };
    },
  };
}

const change = (updates: Row) => ({
  p_actor_user_id: USER,
  p_require_active: true,
  p_task_id: 'task',
  p_task_updates: updates,
});

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              email: MAILBOX,
              email_confirmed_at: '2026-01-01',
              id,
            },
          },
          error: null,
        }),
      },
    },
    from: query,
    rpc,
  }),
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () =>
    state.permissionsKnown
      ? {
          containsPermission: (name: string) =>
            name === 'manage_projects' && state.canManage,
        }
      : null,
  verifyWorkspaceMembershipType: async () => ({ ok: state.isMember }),
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/tasks-api/server/board-access')
  >()),
  loadTaskBoardGuestSharesForBoard: async () => state.boardShares,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: null,
    user: { id: USER },
  }),
}));

import { GET, PATCH } from './route';

const context = { params: Promise.resolve({ shareCode: 'code' }) };
const url = 'https://tasks.tuturuuu.com/api/v1/shared/tasks/code';
const read = () => GET(new NextRequest(url), context);
const write = (body: Row = { name: 'New name' }) =>
  PATCH(
    new NextRequest(url, {
      body: JSON.stringify(body),
      method: 'PATCH',
    }),
    context
  );

const moveToWorkspace = (wsId: string) => {
  const list = state.task.task_lists as { workspace_boards: Row };
  list.workspace_boards.ws_id = wsId;
};

const ownShare = (permission: 'view' | 'edit') => ({
  permission,
  shared_with_user_id: USER,
  task_id: 'task',
});

describe('what a task link allows', () => {
  beforeEach(() => {
    state.boardShares = [];
    state.canManage = false;
    state.isMember = false;
    state.list = { archived: false, board_id: 'board', deleted: false };
    state.permissionsKnown = true;
    state.shares = [];
    state.trashedMeanwhile = false;
    state.updates = [];
    state.task = {
      created_at: '2026-08-01T00:00:00.000Z',
      deleted_at: null,
      id: 'task',
      list_id: 'list',
      name: 'Shared task',
      task_lists: {
        deleted: false,
        id: 'list',
        name: 'List',
        workspace_boards: {
          deleted_at: null,
          id: 'board',
          name: 'Board',
          workspaces: { id: 'workspace', name: 'Workspace' },
          ws_id: 'workspace',
        },
      },
    };
    state.link = {
      id: 'link',
      public_access: 'none',
      requires_invite: false,
      task_id: 'task',
      tasks: state.task,
    };
  });

  it.each<[string, () => void]>([
    [
      'a member with the right',
      () => {
        state.isMember = true;
        state.canManage = true;
      },
    ],
    [
      'a member with an editing share of the task',
      () => {
        state.isMember = true;
        state.shares = [ownShare('edit')];
      },
    ],
    [
      'a member with an editing share of the board',
      () => {
        state.isMember = true;
        state.boardShares = [{ permission: 'edit' }];
      },
    ],
    [
      'an outsider with an editing share',
      () => {
        state.shares = [ownShare('edit')];
      },
    ],
    [
      'an outsider whose mailbox has the stronger share',
      () => {
        state.shares = [
          ownShare('view'),
          { permission: 'edit', shared_with_email: MAILBOX, task_id: 'task' },
        ];
      },
    ],
  ])('lets %s edit', async (_label, prepare) => {
    prepare();
    const response = await read();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      permission: 'edit',
    });
    expect((await write()).status).toBe(200);
    expect(state.updates).toEqual([change({ name: 'New name' })]);
  });

  it.each<[string, boolean, () => void]>([
    [
      'a member without the right',
      true,
      () => {
        state.isMember = true;
      },
    ],
    [
      'a member with viewing shares only',
      true,
      () => {
        state.isMember = true;
        state.shares = [ownShare('view')];
        state.boardShares = [{ permission: 'view' }];
      },
    ],
    [
      'an outsider with a viewing share',
      false,
      () => {
        state.shares = [ownShare('view')];
      },
    ],
    [
      'anyone signed in while a link of the internal workspace is public',
      false,
      () => {
        moveToWorkspace(ROOT_WORKSPACE_ID);
        state.link.public_access = 'view';
      },
    ],
  ])('lets %s read only', async (_label, isWorkspaceMember, prepare) => {
    prepare();
    const response = await read();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ isWorkspaceMember, permission: 'view' });
    expect(body).not.toHaveProperty('workspaceMembers');
    expect((await write()).status).toBe(403);
    expect(state.updates).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['a stranger', () => undefined],
    [
      'a stranger with a public link of any other workspace',
      () => {
        state.link.public_access = 'view';
      },
    ],
    [
      'someone with a share of another task',
      () => {
        state.shares = [{ ...ownShare('edit'), task_id: 'other-task' }];
      },
    ],
  ])('refuses %s', async (_label, prepare) => {
    prepare();
    expect((await read()).status).toBe(403);
    expect((await write()).status).toBe(403);
    expect(state.updates).toEqual([]);
  });

  it.each<[string, () => void]>([
    [
      'in the trash',
      () => {
        state.task.deleted_at = '2027-01-01T00:00:00.000Z';
      },
    ],
    [
      'in a deleted list',
      () => {
        (state.task.task_lists as Row).deleted = true;
      },
    ],
    [
      'on a deleted board',
      () => {
        const list = state.task.task_lists as { workspace_boards: Row };
        list.workspace_boards.deleted_at = '2027-01-01T00:00:00.000Z';
      },
    ],
  ])('answers 404 for a task %s', async (_label, remove) => {
    state.isMember = true;
    state.canManage = true;
    remove();
    expect((await read()).status).toBe(404);
    expect((await write()).status).toBe(404);
    expect(state.updates).toEqual([]);
  });

  it('answers 500 and changes nothing when the rights cannot be read', async () => {
    state.isMember = true;
    state.permissionsKnown = false;
    expect((await read()).status).toBe(500);
    expect((await write()).status).toBe(500);
    expect(state.updates).toEqual([]);
  });

  it.each<[string, number, Row]>([
    ['an open list', 200, {}],
    ['an archived list', 400, { archived: true }],
    ['a deleted list', 400, { deleted: true }],
    ['a list of another board', 400, { board_id: 'other-board' }],
  ])('answers a move into %s with %i', async (_label, status, list) => {
    state.isMember = true;
    state.canManage = true;
    Object.assign(state.list, list);
    const body = { list_id: '00000000-0000-4000-8000-000000000009' };
    expect((await write(body)).status).toBe(status);
    expect(state.updates).toEqual(status === 200 ? [change(body)] : []);
  });

  it('answers 404 when the task goes to the trash during the change', async () => {
    state.isMember = true;
    state.canManage = true;
    state.trashedMeanwhile = true;
    expect((await write()).status).toBe(404);
    expect(state.updates).toEqual([]);
  });
});
