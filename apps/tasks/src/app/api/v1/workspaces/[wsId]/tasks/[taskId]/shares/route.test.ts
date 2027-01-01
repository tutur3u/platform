import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  boardShares: vi.fn(),
  canManage: vi.fn(),
  createAdminClient: vi.fn(),
  session: vi.fn(),
  membership: vi.fn(),
  permissions: vi.fn(),
  normalize: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.session,
}));
vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalize,
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/tasks-api/server/board-access')
  >()),
  loadTaskBoardGuestSharesForBoard: mocks.boardShares,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { DELETE, GET, PATCH, POST } from './route';

const wsId = '00000000-0000-4000-8000-000000000002';
const taskId = '00000000-0000-4000-8000-000000000001';
function fixture({
  enabled = true,
  error = null,
  existing = false,
  missing = false,
  ownShare = null,
  sharePermission = 'view',
  taskWorkspace = wsId,
}: {
  enabled?: boolean | null;
  error?: object | null;
  existing?: boolean;
  missing?: boolean;
  ownShare?: 'view' | 'edit' | null;
  sharePermission?: 'view' | 'edit';
  taskWorkspace?: string;
} = {}) {
  const insert = vi.fn();
  const update = vi.fn();
  const rpc = vi.fn().mockResolvedValue({ data: enabled, error });
  const remove = vi.fn();
  const client = (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      ilike: () => query,
      limit: () => query,
      maybeSingle: async () => ({
        data:
          table === 'tasks'
            ? {
                id: taskId,
                task_lists: {
                  workspace_boards: { id: 'board', ws_id: taskWorkspace },
                },
              }
            : null,
        error: null,
      }),
    };
    return query;
  };
  const from = vi.fn((table: string) => {
    if (table === 'tasks' || table === 'task_shares')
      throw new Error(`Table needs server access: ${table}`);
    return client(table);
  });
  const adminFrom = vi.fn((table: string) => {
    if (table === 'task_shares') {
      let columns = '';
      let byId = false;
      const own = {
        select: (value = '') => {
          columns = value;
          return own;
        },
        eq: (column: string) => {
          byId ||= column === 'id';
          return own;
        },
        ilike: () => own,
        limit: () => own,
        order: async () => ({ data: [{ id: 'share-a' }], error: null }),
        // By id: the share to change. With its id: the share of the recipient.
        // Otherwise: what the signed-in person was given.
        maybeSingle: async () => {
          const share = { id: 'share-a', permission: sharePermission };
          if (byId) return { data: missing ? null : share, error: null };
          if (columns.startsWith('id'))
            return { data: existing ? share : null, error: null };
          return {
            data: ownShare && { permission: ownShare },
            error: null,
          };
        },
        insert: (row: unknown) => {
          insert(row);
          return own;
        },
        update: (row: unknown) => {
          update(row);
          return own;
        },
        delete: () => {
          const filters: unknown[] = [];
          const deletion = {
            eq: (...filter: unknown[]) => {
              filters.push(filter);
              return deletion;
            },
            then: (resolve: (value: unknown) => unknown) => {
              remove(filters);
              return resolve({ count: 1, error: null });
            },
          };
          return deletion;
        },
        single: async () => ({ data: { id: 'share-a' }, error: null }),
      };
      return own;
    }
    if (table !== 'tasks') throw new Error(`Unexpected table: ${table}`);
    return client(table);
  });
  mocks.createAdminClient.mockResolvedValue({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id } },
          error: null,
        }),
      },
    },
    from: adminFrom,
  });
  mocks.boardShares.mockResolvedValue([]);
  mocks.canManage.mockReturnValue(true);
  mocks.permissions.mockResolvedValue({ containsPermission: mocks.canManage });
  const supabase = { from, rpc };
  mocks.session.mockResolvedValue({
    user: { id: 'actor-a' },
    authError: null,
    supabase,
  });
  mocks.normalize.mockResolvedValue(wsId);
  mocks.membership.mockResolvedValue({ ok: true });
  return { adminFrom, insert, remove, update, rpc, from };
}
function post(permission = 'view') {
  return POST(
    new Request('https://synthetic.invalid/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'recipient@synthetic.invalid',
        permission,
      }),
    }) as never,
    { params: Promise.resolve({ wsId, taskId }) }
  );
}
function patch(permission: 'view' | 'edit') {
  return PATCH(
    new Request('https://synthetic.invalid/shares', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '00000000-0000-4000-8000-000000000003',
        permission,
      }),
    }) as never,
    { params: Promise.resolve({ wsId, taskId }) }
  );
}

describe('task share POST creation boundary', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each([false, null])(
    'denies disabled or unknown sharing (%s) without inserting',
    async (enabled) => {
      const db = fixture({ enabled });
      expect((await post()).status).toBe(403);
      expect(db.rpc).toHaveBeenCalledWith('is_task_sharing_enabled', {
        p_task_id: taskId,
      });
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    }
  );
  it('fails closed on policy lookup error without inserting', async () => {
    const db = fixture({ enabled: null, error: {} });
    expect((await post()).status).toBe(500);
    expect(db.insert).not.toHaveBeenCalled();
  });
  it('creates a new share when the policy is enabled', async () => {
    const db = fixture();
    expect((await post()).status).toBe(201);
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: taskId, shared_by_user_id: 'actor-a' })
    );
  });
  it('preserves existing share updates while new sharing is disabled', async () => {
    const db = fixture({ enabled: false, existing: true });
    expect((await post()).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('denies a foreign task before policy lookup or insertion', async () => {
    const db = fixture({ taskWorkspace: 'foreign-workspace' });
    expect((await post()).status).toBe(404);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });
  it('denies a nonmember before querying task or inserting', async () => {
    const db = fixture();
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await post()).status).toBe(403);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.adminFrom).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });
});

describe('who counts as the giver', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['POST', () => post('edit')],
    ['PATCH', () => patch('edit')],
  ])('%s names the person who raises a share', async (_method, send) => {
    const db = fixture({ existing: true });
    expect((await send()).status).toBe(200);
    expect(db.update.mock.calls).toEqual([
      [{ permission: 'edit', shared_by_user_id: 'actor-a' }],
    ]);
  });

  it.each([
    ['POST lowers it', () => post('view'), 'view'],
    ['PATCH lowers it', () => patch('view'), 'view'],
    ['POST repeats it', () => post('edit'), 'edit'],
  ])('keeps the giver when %s', async (_label, send, permission) => {
    const db = fixture({ existing: true, sharePermission: 'edit' });
    expect((await send()).status).toBe(200);
    expect(db.update.mock.calls).toEqual([[{ permission }]]);
  });

  it('answers 404 for a share of another task', async () => {
    const db = fixture({ missing: true });
    expect((await patch('view')).status).toBe(404);
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('task share GET', () => {
  it('lists the shares with server access', async () => {
    fixture();
    const response = await GET({} as never, {
      params: Promise.resolve({ wsId, taskId }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      shares: [{ id: 'share-a' }],
    });
  });
});

describe('task share DELETE', () => {
  it('withdraws only a share of the checked task', async () => {
    const db = fixture();
    mocks.canManage.mockReturnValue(false);
    const shareId = '00000000-0000-4000-8000-000000000003';
    const response = await DELETE(
      new Request(`https://synthetic.invalid/shares?id=${shareId}`, {
        method: 'DELETE',
      }) as never,
      { params: Promise.resolve({ wsId, taskId }) }
    );
    expect(response.status).toBe(200);
    expect(db.remove).toHaveBeenCalledWith([
      ['id', shareId],
      ['task_id', taskId],
    ]);
  });
});

describe('nobody gives more access than they have', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['a new share', () => post('edit'), false],
    ['an existing share of the same person', () => post('edit'), true],
    ['a raised share', () => patch('edit'), true],
  ])(
    'refuses editing access for %s without the right',
    async (_label, send, existing) => {
      const db = fixture({ existing, ownShare: 'view' });
      mocks.canManage.mockReturnValue(false);
      const response = await send();
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        code: 'TASK_SHARE_EDIT_NOT_ALLOWED',
      });
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['POST', () => post('edit')],
    ['PATCH', () => patch('edit')],
  ])(
    '%s answers 500 and writes nothing when the rights cannot be read',
    async (_method, send) => {
      const db = fixture({ existing: true, ownShare: 'edit' });
      mocks.permissions.mockResolvedValue(null);
      expect((await send()).status).toBe(500);
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    }
  );

  it('still lets such a member share for viewing and lower a share', async () => {
    const db = fixture();
    mocks.canManage.mockReturnValue(false);
    expect((await post('view')).status).toBe(201);
    expect((await patch('view')).status).toBe(200);
    expect(db.update).toHaveBeenCalledWith({ permission: 'view' });
  });

  it.each([
    ['the right', () => undefined, null],
    [
      'an editing share of the board',
      () => {
        mocks.canManage.mockReturnValue(false);
        mocks.boardShares.mockResolvedValue([{ permission: 'edit' }]);
      },
      null,
    ],
    [
      'an editing share of the task',
      () => {
        mocks.canManage.mockReturnValue(false);
      },
      'edit' as const,
    ],
  ])('lets a member with %s give it', async (_label, prepare, ownShare) => {
    fixture({ ownShare });
    prepare();
    expect((await post('edit')).status).toBe(201);
    expect((await patch('edit')).status).toBe(200);
  });
});
