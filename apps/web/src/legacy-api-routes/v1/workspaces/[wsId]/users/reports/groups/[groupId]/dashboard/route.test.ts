import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  fetchManagersForGroups: vi.fn(),
  getPermissions: vi.fn(),
  getUserGroupMemberships: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  serverLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/groups-utils', () => ({
  fetchManagersForGroups: mocks.fetchManagersForGroups,
  getUserGroupMemberships: mocks.getUserGroupMemberships,
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: mocks.serverLogger,
}));

function request(search = '') {
  return new Request(`https://app.test/api${search}`);
}

function params() {
  return {
    params: Promise.resolve({
      groupId: 'group-1',
      wsId: 'ws-1',
    }),
  };
}

describe('group report dashboard route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) => wsId);
  });

  it('returns a stable code for invalid query parameters', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      request(`?reportId=${'x'.repeat(300)}`),
      params()
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: 'REPORTS_INVALID_QUERY',
      message: 'Invalid query parameters',
    });
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('returns a stable code when report permissions are missing', async () => {
    const { GET } = await import('./route');
    mocks.getPermissions.mockResolvedValue({
      containsPermission: vi.fn(() => false),
    });

    const response = await GET(request(), params());

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: 'REPORTS_PERMISSION_DENIED',
      message: 'Missing permission to view reports',
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('returns a stable code when a non-manager cannot access the group', async () => {
    const { GET } = await import('./route');
    mocks.getPermissions.mockResolvedValue({
      containsPermission: vi.fn((permission: string) => {
        if (permission === 'view_user_groups_reports') return true;
        if (permission === 'manage_users') return false;
        return false;
      }),
    });
    mocks.getUserGroupMemberships.mockResolvedValue(['another-group']);

    const response = await GET(request(), params());

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: 'REPORTS_GROUP_FORBIDDEN',
      message: 'Missing access to this report group',
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  describe('private fields', () => {
    const report = {
      id: 'report-1',
      creator_email: 'creator@example.invalid',
      creator_full_name: 'Synthetic Teacher',
      modifier_email: 'editor@example.invalid',
      user_email: 'student@example.invalid',
      user_full_name: 'Synthetic Student',
      user_note: 'Private report note',
    };
    const person = {
      id: 'user-1',
      full_name: 'Synthetic Student',
      note: 'Private note',
    };

    /** Accepts every filter; `maybeSingle` returns the first row. */
    function query(rows: unknown[]) {
      let single = false;
      const builder: unknown = new Proxy(
        {},
        {
          get(_target, property) {
            if (property === 'then')
              return (resolve: (value: unknown) => unknown) =>
                resolve({
                  data: single ? (rows[0] ?? null) : rows,
                  error: null,
                });
            return () => {
              if (property === 'maybeSingle') single = true;
              return builder;
            };
          },
        }
      );
      return builder;
    }

    async function load(...allowed: string[]) {
      const { GET } = await import('./route');
      mocks.getPermissions.mockResolvedValue({
        containsPermission: (permission: string) =>
          ['view_user_groups_reports', ...allowed].includes(permission),
      });
      mocks.getUserGroupMemberships.mockResolvedValue(['group-1']);
      mocks.fetchManagersForGroups.mockResolvedValue({
        'group-1': [{ id: 'manager-1', email: 'manager@example.invalid' }],
      });
      mocks.createAdminClient.mockResolvedValue({
        from: (table: string) =>
          query(
            table === 'workspace_user_groups'
              ? [{ id: 'group-1', name: 'Class' }]
              : []
          ),
        rpc: (name: string) =>
          query(name === 'get_workspace_users' ? [person] : []),
        schema: () => ({ from: () => query([report]) }),
      });
      const response = await GET(
        request('?userId=user-1&reportId=report-1'),
        params()
      );
      expect(response.status).toBe(200);
      return response.json();
    }

    it('returns no private note or email without the permission', async () => {
      const body = await load();
      expect(JSON.stringify(body)).not.toMatch(/private|@/i);
      expect(body.users).toEqual([
        { id: 'user-1', full_name: 'Synthetic Student' },
      ]);
      expect(body.reports).toEqual([{ id: 'report-1' }]);
      expect(body.managers).toEqual([{ id: 'manager-1', full_name: null }]);
      expect(body.reportDetail).toEqual({
        id: 'report-1',
        creator_name: 'Synthetic Teacher',
        last_delivery_error: null,
        user_name: 'Synthetic Student',
        user_note: null,
      });
    });

    it('keeps the private note of the selected student with the permission', async () => {
      const body = await load('view_users_private_info');
      expect(body.users[0].note).toBe('Private note');
      expect(body.reports).toEqual([{ id: 'report-1' }]);
      expect(body.managers).toEqual([{ id: 'manager-1', full_name: null }]);
      expect(body.reportDetail).toEqual({
        id: 'report-1',
        creator_name: 'Synthetic Teacher',
        user_name: 'Synthetic Student',
        user_note: 'Private report note',
      });
    });
  });
});
