import { parseWorkspaceUserGroupAttendanceShowManagers } from '@tuturuuu/internal-api/user-group-attendance';
import { ATTENDANCE_SHOW_MANAGERS_CONFIG_ID } from '@tuturuuu/internal-api/workspace-configs';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getGroupGuestUserIds,
  getGroupRow,
} from '@tuturuuu/users-core/lib/user-groups/server-data';
import { listUserGroupSessions } from '@tuturuuu/users-core/lib/user-groups/session-schedule';
import type { InitialAttendanceProps } from '@tuturuuu/users-ui/components/group-attendance-client';
import GroupAttendanceClient from '@tuturuuu/users-ui/components/group-attendance-client';
import { buildAttendanceMap } from '@tuturuuu/users-ui/components/group-attendance-utils';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { getTodayIn, getWorkspaceTimezone } from '@/lib/attendance-today';
import { getContactsWorkspacePermissions } from '@/lib/workspace';

export const metadata: Metadata = {
  title: 'Attendance',
  description:
    'Manage Attendance in the Group area of your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{
    locale: string;
    wsId: string;
    groupId: string;
  }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function UserGroupAttendancePage({
  params,
  searchParams,
}: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId, groupId }) => {
        const permissions = await getContactsWorkspacePermissions(wsId);
        if (!permissions) notFound();
        const { containsPermission } = permissions;
        const canCheckUserAttendance = containsPermission(
          'check_user_attendance'
        );
        if (!canCheckUserAttendance) {
          notFound();
        }
        const canUpdateAttendance = containsPermission(
          'update_user_attendance'
        );
        const sp = await searchParams;

        const requestedDateParam = sp?.date;
        const requestedSessionParam = sp?.session;
        const requestedDate = Array.isArray(requestedDateParam)
          ? requestedDateParam[0]
          : requestedDateParam;
        const requestedSessionId = Array.isArray(requestedSessionParam)
          ? requestedSessionParam[0]
          : requestedSessionParam;
        const workspaceTimezone = await getWorkspaceTimezone(
          await createAdminClient(),
          wsId
        );
        const effectiveDate =
          requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
            ? requestedDate
            : getTodayIn(workspaceTimezone);

        const group = await getGroupRow(wsId, groupId);
        if (!group) notFound();

        const {
          sessions,
          sessionRange,
          members,
          showManagers,
          attendance: attendanceMap,
        } = await getInitialAttendanceData(
          wsId,
          groupId,
          effectiveDate,
          requestedSessionId,
          containsPermission('view_users_private_info')
        );

        return (
          <GroupAttendanceClient
            wsId={wsId}
            groupId={groupId}
            initialSessions={sessions}
            initialSessionRange={sessionRange}
            initialMembers={members}
            initialShowManagers={showManagers}
            initialDate={effectiveDate}
            initialSessionId={requestedSessionId}
            initialAttendance={attendanceMap}
            canUpdateAttendance={canUpdateAttendance}
            startingDate={group.starting_date}
            endingDate={group.ending_date}
            workspaceTimezone={workspaceTimezone}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}

async function getInitialAttendanceData(
  wsId: string,
  groupId: string,
  dateYYYYMMDD: string,
  sessionId: string | null | undefined,
  canViewPrivateInfo: boolean
) {
  const sbAdmin = await createAdminClient();
  const monthStart = new Date(`${dateYYYYMMDD}T00:00:00.000Z`);
  const rangeStart = new Date(
    monthStart.getUTCFullYear(),
    monthStart.getUTCMonth(),
    1 - 7
  );
  const rangeEnd = new Date(
    monthStart.getUTCFullYear(),
    monthStart.getUTCMonth() + 1,
    8
  );

  // Members and the day's attendance are independent — fetch in parallel.
  const attendanceQuery = sbAdmin
    .from('user_group_attendance')
    .select('user_id, status, notes, session_id')
    .eq('group_id', groupId)
    .eq('date', dateYYYYMMDD);

  const [membersRes, attRes, sessionData, configRes] = await Promise.all([
    sbAdmin
      .from('workspace_user_groups_users')
      .select(
        'workspace_users!workspace_user_roles_users_user_id_fkey!inner(id, display_name, full_name, email, phone, avatar_url, archived, archived_until), role'
      )
      .eq('group_id', groupId),
    sessionId
      ? attendanceQuery.or(`session_id.eq.${sessionId},session_id.is.null`)
      : attendanceQuery.is('session_id', null),
    listUserGroupSessions({
      from: rangeStart.toISOString(),
      groupId,
      includeCancelled: true,
      supabase: sbAdmin,
      to: rangeEnd.toISOString(),
      wsId,
    }),
    sbAdmin
      .from('workspace_configs')
      .select('value')
      .eq('ws_id', wsId)
      .eq('id', ATTENDANCE_SHOW_MANAGERS_CONFIG_ID)
      .maybeSingle(),
  ]);

  if (configRes.error) throw configRes.error;

  const membersRows = membersRes.data ?? [];
  const attendanceRows = (attRes.data ?? []) as unknown as Array<{
    user_id: string;
    status: string;
    notes: string | null;
    session_id: string | null;
  }>;

  // Batch guest lookup instead of one is_user_guest RPC per member.
  const guestIds = await getGroupGuestUserIds(
    sbAdmin,
    membersRows.map((row) => row.workspace_users.id)
  );

  // Without the permission, the page gets no email, not even as a name.
  const getName = (name: string | null) =>
    canViewPrivateInfo ? name : nameWithoutEmail(name);

  const members = membersRows.map((row) => ({
    id: row.workspace_users.id,
    display_name: getName(row.workspace_users.display_name),
    full_name: getName(row.workspace_users.full_name),
    ...(canViewPrivateInfo && { email: row.workspace_users.email }),
    phone: row.workspace_users.phone,
    avatar_url: row.workspace_users.avatar_url,
    archived: row.workspace_users.archived,
    archived_until: row.workspace_users.archived_until,
    role: row.role,
    isGuest: guestIds.has(row.workspace_users.id),
  }));

  type AttendanceEntry = NonNullable<
    InitialAttendanceProps['initialAttendance']
  >[string];

  // A failed read is not a day without marks: null makes the page read again.
  const attendance: Record<string, AttendanceEntry> | null = attRes.error
    ? null
    : buildAttendanceMap(attendanceRows, sessionId);

  return {
    sessions: sessionData.data,
    sessionRange: {
      from: rangeStart.toISOString(),
      to: rangeEnd.toISOString(),
    },
    members,
    showManagers: parseWorkspaceUserGroupAttendanceShowManagers(
      configRes.data?.value
    ),
    attendance,
  };
}
