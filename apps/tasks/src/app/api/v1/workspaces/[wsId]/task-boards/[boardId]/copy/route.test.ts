import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  containsPermission: vi.fn(),
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: async (id: string) => id,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));

import { POST } from './route';

const WS = '00000000-0000-4000-8000-000000000001';
const OTHER_WS = '00000000-0000-4000-8000-000000000002';
const BOARD = '00000000-0000-4000-8000-000000000003';
const USER = { id: '00000000-0000-4000-8000-000000000005' };

let boardWsId: string;
let inserted: Record<string, Array<Record<string, unknown>>>;

const source = {
  id: BOARD,
  name: 'Plan',
  task_lists: [
    {
      deleted: false,
      id: 'list-a',
      name: 'To do',
      status: 'active',
      tasks: [
        { deleted_at: null, name: 'Kept' },
        { deleted_at: '2027-01-01T00:00:00Z', name: 'Deleted' },
      ],
    },
    {
      deleted: true,
      id: 'list-b',
      name: 'Old',
      status: 'active',
      tasks: [{ deleted_at: null, name: 'On a deleted list' }],
    },
  ],
};

const adminClient = {
  from: (table: string) => {
    if (table === 'tasks')
      return {
        insert: async (rows: Array<Record<string, unknown>>) => {
          inserted.tasks = rows;
          return { error: null };
        },
      };
    if (table !== 'workspace_boards')
      throw new Error(`Unexpected table: ${table}`);
    const filters: Record<string, unknown> = {};
    const read = {
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return read;
      },
      is: () => read,
      single: async () =>
        filters.ws_id === boardWsId && filters.id === BOARD
          ? { data: source, error: null }
          : { data: null, error: { code: 'PGRST116' } },
    };
    return {
      insert: (row: Record<string, unknown>) => {
        inserted.workspace_boards = [row];
        return {
          select: () => ({
            single: async () => ({
              data: { id: 'new-board', name: row.name },
              error: null,
            }),
          }),
        };
      },
      select: () => read,
    };
  },
};

/** The person's own client: it may write lists, never `tasks`. */
const sessionClient = {
  from: (table: string) => {
    if (table !== 'task_lists') throw new Error(`Unexpected table: ${table}`);
    return {
      delete: () => ({ eq: async () => ({ error: null }) }),
      insert: (rows: Array<Record<string, unknown>>) => {
        inserted.task_lists = rows;
        return {
          select: () => ({
            order: async () => ({
              data: rows.map((_row, index) => ({ id: `new-list-${index}` })),
              error: null,
            }),
          }),
        };
      },
    };
  },
};

const copy = (targetWorkspaceId = WS) =>
  POST(
    new Request(`https://tasks.tuturuuu.com/copy`, {
      body: JSON.stringify({ targetWorkspaceId }),
      method: 'POST',
    }),
    { params: Promise.resolve({ boardId: BOARD, wsId: WS }) }
  );

describe('copying a board', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    boardWsId = WS;
    inserted = {};
    mocks.createAdminClient.mockResolvedValue(adminClient);
    mocks.containsPermission.mockReturnValue(true);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: mocks.containsPermission,
    });
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: sessionClient,
      user: USER,
    });
  });

  it('copies lists and tasks in the name of the member', async () => {
    const response = await copy();
    expect(response.status).toBe(200);
    expect(mocks.containsPermission).toHaveBeenCalledWith('manage_projects');
    expect(inserted.task_lists).toHaveLength(1);
    expect(inserted.tasks).toEqual([
      expect.objectContaining({
        creator_id: USER.id,
        list_id: 'new-list-0',
        name: 'Kept',
      }),
    ]);
  });

  it('needs a session', async () => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: null,
      user: null,
    });
    expect((await copy()).status).toBe(401);
    expect(inserted).toEqual({});
  });

  it('refuses a member without the right', async () => {
    mocks.containsPermission.mockReturnValue(false);
    expect((await copy()).status).toBe(403);
    expect(inserted).toEqual({});
  });

  it('refuses someone from outside', async () => {
    mocks.getPermissions.mockResolvedValue(null);
    expect((await copy()).status).toBe(403);
    expect(inserted).toEqual({});
  });

  it('answers 404 for a board of another workspace', async () => {
    boardWsId = OTHER_WS;
    expect((await copy()).status).toBe(404);
    expect(inserted).toEqual({});
  });

  it('refuses another workspace as the target', async () => {
    expect((await copy(OTHER_WS)).status).toBe(403);
    expect(inserted).toEqual({});
  });
});
