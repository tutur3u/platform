import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadInitialUserGroups } from './bootstrap';

const mocks = vi.hoisted(() => ({
  admin: { kind: 'admin-client' },
  applyAttendance: vi.fn((groups) => groups),
  applySnapshot: vi.fn((groups) => groups),
  countGroups: vi.fn(),
  createAdminClient: vi.fn(),
  fetchAttendance: vi.fn(),
  fetchManagers: vi.fn(),
  getCountManagers: vi.fn(),
  getToday: vi.fn(),
  listGroups: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@/lib/attendance-today', () => ({
  getWorkspaceToday: mocks.getToday,
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/groups-utils', () => ({
  applyAttendanceMemberCounts: mocks.applyAttendance,
  applyTodayAttendanceSnapshot: mocks.applySnapshot,
  fetchManagersForGroups: mocks.fetchManagers,
  fetchTodayAttendanceForGroups: mocks.fetchAttendance,
  getShouldCountManagersInAttendance: mocks.getCountManagers,
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/table-repository', () => ({
  countUserGroupsForTable: mocks.countGroups,
  listUserGroupsForTable: mocks.listGroups,
}));

describe('loadInitialUserGroups', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue(mocks.admin);
    mocks.listGroups.mockResolvedValue([{ id: 'group-1', name: 'Group 1' }]);
    mocks.countGroups.mockResolvedValue(1);
    mocks.fetchManagers.mockResolvedValue(new Map());
    mocks.fetchAttendance.mockResolvedValue(new Map());
    mocks.getCountManagers.mockResolvedValue(false);
    mocks.getToday.mockResolvedValue('2026-12-23');
  });
  afterEach(() => vi.useRealTimers());

  it("adds attendance for the workspace's own day", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-22T23:30:00Z') });

    await loadInitialUserGroups({
      accessibleGroupIds: null,
      wsId: 'workspace-1',
    });

    expect(mocks.getToday).toHaveBeenCalledWith(mocks.admin, 'workspace-1');
    expect(mocks.fetchAttendance).toHaveBeenCalledWith(
      mocks.admin,
      ['group-1'],
      '2026-12-23'
    );
    expect(mocks.applySnapshot).toHaveBeenCalledWith(
      [{ id: 'group-1', name: 'Group 1' }],
      new Map(),
      '2026-12-23'
    );
  });

  it('uses both actor-linked groups for rows, counts, and attendance enrichment', async () => {
    const groupIds = ['group-1', 'group-2'];
    const groups = groupIds.map((id) => ({ id, name: id }));
    mocks.listGroups.mockResolvedValue(groups);
    mocks.countGroups.mockResolvedValue(2);

    await expect(
      loadInitialUserGroups({
        accessibleGroupIds: groupIds,
        wsId: 'workspace-1',
      })
    ).resolves.toEqual({ data: groups, count: 2 });

    const scope = expect.objectContaining({
      accessibleGroupIds: groupIds,
      wsId: 'workspace-1',
    });
    expect(mocks.listGroups).toHaveBeenCalledWith(scope);
    expect(mocks.countGroups).toHaveBeenCalledWith(scope);
    expect(mocks.fetchManagers).toHaveBeenCalledWith(mocks.admin, groupIds);
  });

  it.each([false, true])(
    'gates manager email with private-info grant %s',
    async (canViewPrivateInfo) => {
      const manager = { id: 'manager-a', email: 'manager@example.invalid' };
      mocks.listGroups.mockResolvedValue([
        { id: 'group-1', managers: [manager], attendance_amount: 2 },
      ]);

      await expect(
        loadInitialUserGroups({
          accessibleGroupIds: ['group-1'],
          canViewPrivateInfo,
          wsId: 'workspace-1',
        })
      ).resolves.toEqual({
        data: [
          {
            id: 'group-1',
            managers: [
              { ...manager, email: canViewPrivateInfo ? manager.email : null },
            ],
            attendance_amount: 2,
          },
        ],
        count: 1,
      });
    }
  );

  it('returns a genuine restricted empty result when no groups are assigned', async () => {
    await expect(
      loadInitialUserGroups({ accessibleGroupIds: [], wsId: 'workspace-1' })
    ).resolves.toEqual({ data: [], count: 0 });
    expect(mocks.listGroups).not.toHaveBeenCalled();
  });

  it('lets broad group viewers query all groups without membership filtering', async () => {
    await loadInitialUserGroups({
      accessibleGroupIds: null,
      wsId: 'workspace-1',
    });

    expect(mocks.listGroups).toHaveBeenCalledWith(
      expect.objectContaining({ accessibleGroupIds: null })
    );
  });

  it('does not seed request failures as successful empty data', async () => {
    const error = new Error('private server detail');
    mocks.listGroups.mockRejectedValue(error);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(
      loadInitialUserGroups({
        accessibleGroupIds: ['group-1'],
        wsId: 'workspace-1',
      })
    ).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalledWith(
      'Error fetching initial user groups:',
      error
    );

    consoleError.mockRestore();
  });
});
