import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { UserGroup } from '@tuturuuu/types/primitives/UserGroup';
import {
  applyAttendanceMemberCounts,
  applyTodayAttendanceSnapshot,
  fetchManagersForGroups,
  fetchTodayAttendanceForGroups,
  getShouldCountManagersInAttendance,
} from '@tuturuuu/users-core/lib/user-groups/groups-utils';
import {
  countUserGroupsForTable,
  listUserGroupsForTable,
} from '@tuturuuu/users-core/lib/user-groups/table-repository';
import { getWorkspaceToday } from '@/lib/attendance-today';

export type UserGroupStatusFilter = 'all' | 'active' | 'archived';

export async function loadInitialUserGroups({
  accessibleGroupIds,
  canViewPrivateInfo = false,
  page = '1',
  pageSize = '50',
  q,
  status = 'active',
  wsId,
}: {
  accessibleGroupIds: string[] | null;
  canViewPrivateInfo?: boolean;
  page?: string;
  pageSize?: string;
  q?: string;
  status?: UserGroupStatusFilter;
  wsId: string;
}) {
  try {
    if (accessibleGroupIds?.length === 0) return { data: [], count: 0 };
    const sbAdmin = await createAdminClient();

    const parsedPage = Number.parseInt(page, 10);
    const parsedSize = Number.parseInt(pageSize, 10);
    const validPage =
      !Number.isNaN(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const validPageSize = Math.min(
      !Number.isNaN(parsedSize) && parsedSize > 0 ? parsedSize : 10,
      100
    );

    const [fetchedGroups, filteredCount, today] = await Promise.all([
      listUserGroupsForTable({
        accessibleGroupIds,
        client: sbAdmin,
        page: validPage,
        pageSize: validPageSize,
        q,
        status,
        wsId,
      }),
      countUserGroupsForTable({
        accessibleGroupIds,
        client: sbAdmin,
        q,
        status,
        wsId,
      }),
      getWorkspaceToday(sbAdmin, wsId),
    ]);

    let groups = fetchedGroups as UserGroup[];
    if (groups.length > 0) {
      const groupIds = groups.map((group) => group.id);
      const [managersByGroup, countManagers, attendanceByGroup] =
        await Promise.all([
          fetchManagersForGroups(sbAdmin, groupIds),
          getShouldCountManagersInAttendance(wsId),
          fetchTodayAttendanceForGroups(sbAdmin, groupIds, today),
        ]);

      groups = applyAttendanceMemberCounts(
        groups,
        managersByGroup,
        countManagers
      );
      groups = applyTodayAttendanceSnapshot(groups, attendanceByGroup, today);
    }

    if (!canViewPrivateInfo) {
      groups = groups.map((group) =>
        group.managers
          ? {
              ...group,
              managers: group.managers.map((manager) => ({
                ...manager,
                email: null,
              })),
            }
          : group
      );
    }

    return { data: groups, count: filteredCount };
  } catch (error) {
    console.error('Error fetching initial user groups:', error);
    return undefined;
  }
}
