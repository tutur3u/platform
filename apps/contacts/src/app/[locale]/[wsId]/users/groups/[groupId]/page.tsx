import { Separator } from '@tuturuuu/ui/separator';
import {
  getCachedGroupCourseManagedStatus,
  getCachedGroupRow,
} from '@tuturuuu/users-core/lib/user-groups/server-cache';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import {
  getContactsGroupScope,
  getContactsWorkspaceAccess,
} from '@/lib/workspace';
import { GroupOverviewSkeleton } from './_components/card-skeletons';
import {
  GroupOverview,
  type GroupOverviewSearchParams,
} from './_components/group-overview';

export const metadata: Metadata = {
  title: 'Group Details',
  description:
    'Manage Group Details in the Groups area of your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{
    locale: string;
    wsId: string;
    groupId: string;
  }>;
  searchParams: Promise<GroupOverviewSearchParams>;
}

export default async function UserGroupDetailsPage({
  params,
  searchParams,
}: Props) {
  await connection();

  return WorkspaceWrapper({
    params,
    fallback: <GroupOverviewSkeleton />,
    children: async ({ wsId, groupId }) => {
      const access = await getContactsWorkspaceAccess(wsId);
      if (!access) notFound();
      const { containsPermission } = access.permissions;
      const accessibleGroupIds = await getContactsGroupScope(wsId);
      if (accessibleGroupIds && !accessibleGroupIds.includes(groupId))
        notFound();

      if (!(await getCachedGroupRow(wsId, groupId))) notFound();

      const canViewPersonalInfo = containsPermission('view_users_private_info');
      const canViewPublicInfo = containsPermission('view_users_public_info');
      const canUpdateUserGroups = containsPermission('update_user_groups');
      const canManageCourses = containsPermission('manage_courses');
      const isCourseManagedGroup = await getCachedGroupCourseManagedStatus(
        wsId,
        groupId
      );
      const canManageGroupMembers =
        canManageCourses || (canUpdateUserGroups && !isCourseManagedGroup);
      const canManageGroupManagers = canManageCourses;
      const canViewAuditLogs =
        accessibleGroupIds === null &&
        containsPermission('manage_workspace_audit_logs');

      const canViewUserGroupsPosts = containsPermission(
        'view_user_groups_posts'
      );
      const canCreateUserGroupsPosts = containsPermission(
        'create_user_groups_posts'
      );
      const canUpdateUserGroupsPosts = containsPermission(
        'update_user_groups_posts'
      );
      const canDeleteUserGroupsPosts = containsPermission(
        'delete_user_groups_posts'
      );

      return (
        <>
          <GroupOverview
            wsId={wsId}
            groupId={groupId}
            searchParams={searchParams}
            canViewAllGroups={accessibleGroupIds === null}
            canViewPersonalInfo={canViewPersonalInfo}
            canViewPublicInfo={canViewPublicInfo}
            canManageGroupMembers={canManageGroupMembers}
            canManageGroupManagers={canManageGroupManagers}
            canUpdateUserGroups={canUpdateUserGroups}
            canViewAuditLogs={canViewAuditLogs}
            canViewUserGroupsPosts={canViewUserGroupsPosts}
            canCreateUserGroupsPosts={canCreateUserGroupsPosts}
            canUpdateUserGroupsPosts={canUpdateUserGroupsPosts}
            canDeleteUserGroupsPosts={canDeleteUserGroupsPosts}
          />
          <Separator className="my-5" />
        </>
      );
    },
  });
}
