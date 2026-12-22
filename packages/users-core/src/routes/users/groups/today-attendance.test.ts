import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({
  attendance: vi.fn(),
  tables: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      mocks.tables.push(table);
      return {
        select: () => ({ in: () => ({ eq: mocks.attendance }) }),
      };
    },
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: async () => ({
    containsPermission: () => true,
    withoutPermission: () => false,
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveRequestActorAuthUid: async () => 'actor-1',
  resolveUserGroupRouteWorkspaceId: async () => 'ws-1',
}));
vi.mock(
  '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope',
  () => ({
    getContactsGroupRequestActor: () => null,
    getGroupRouteReadScope: vi.fn(),
  })
);
vi.mock('@tuturuuu/users-core/lib/user-groups/table-repository', () => ({
  countUserGroupsForTable: async () => 2,
  listUserGroupsForTable: async () => [
    { amount: 2, id: 'group-1', name: 'One', sessions: ['2026-12-23'] },
    { amount: 1, id: 'group-2', name: 'Two', sessions: ['2026-12-22'] },
  ],
}));
vi.mock(
  '@tuturuuu/users-core/lib/user-groups/groups-utils',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/users-core/lib/user-groups/groups-utils')
    >()),
    fetchManagersForGroups: async () => ({}),
    getShouldCountManagersInAttendance: async () => true,
  })
);

async function list(search = '') {
  const response = await GET(
    new Request(`https://contacts.example.com/api?${search}`),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
  return { body: await response.json(), status: response.status };
}

describe('class list attendance', () => {
  beforeEach(() => {
    mocks.tables = [];
    mocks.attendance.mockReset().mockResolvedValue({
      data: [
        { group_id: 'group-1', status: 'PRESENT', user_id: 'user-1' },
        { group_id: 'group-1', status: 'ABSENT', user_id: 'user-2' },
      ],
      error: null,
    });
  });

  it.each(['', 'q=o&', 'status=all&', 'page=2&'])(
    'adds the requested day to every class with %j',
    async (search) => {
      const { body, status } = await list(
        `${search}attendanceDate=2026-12-23`
      );

      expect(status).toBe(200);
      expect(body.count).toBe(2);
      expect(body.data).toMatchObject([
        {
          id: 'group-1',
          today_attendance: {
            absent: 1,
            attended: 1,
            available: true,
            count: 2,
          },
        },
        {
          id: 'group-2',
          today_attendance: {
            absent: 0,
            attended: 0,
            available: false,
            count: 1,
          },
        },
      ]);
      expect(mocks.attendance).toHaveBeenCalledWith('date', '2026-12-23');
      expect(mocks.tables).toEqual(['user_group_attendance']);
    }
  );

  it('answers without attendance and without a read when no day is given', async () => {
    const { body, status } = await list();

    expect(status).toBe(200);
    expect(body.data).toHaveLength(2);
    for (const group of body.data) {
      expect(group).not.toHaveProperty('today_attendance');
    }
    expect(mocks.tables).toEqual([]);
  });

  it.each(['', '23-12-2026', '2026-02-30', '2026-12-23T00:00:00Z'])(
    'refuses the day %j',
    async (day) => {
      const { body, status } = await list(`attendanceDate=${day}`);

      expect(status).toBe(400);
      expect(body.message).toBe('Invalid query parameters');
      expect(mocks.tables).toEqual([]);
    }
  );
});
