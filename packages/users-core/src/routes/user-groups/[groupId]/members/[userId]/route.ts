import { canReachGroupForMemberChange } from '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { memberChangeRefusal } from '@tuturuuu/users-core/lib/user-groups/member-change-refusal';
import { revalidateUserGroupCache } from '@tuturuuu/users-core/lib/user-groups/revalidate';
import { getUserGroupRoutePermissions } from '@tuturuuu/users-core/lib/user-groups/route-auth';
import {
  resolveRequestActorAuthUid,
  resolveUserGroupRouteWorkspaceId,
} from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { NextResponse } from 'next/server';

interface Params {
  params: Promise<{ groupId: string; userId: string; wsId: string }>;
}

export async function DELETE(request: Request, { params }: Params) {
  const { groupId, userId, wsId: rawWsId } = await params;
  const wsId = await resolveUserGroupRouteWorkspaceId(rawWsId, request);
  const permissions = await getUserGroupRoutePermissions(wsId, request);

  if (!permissions) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (
    permissions.withoutPermission('manage_courses') &&
    permissions.withoutPermission('update_user_groups')
  ) {
    return NextResponse.json(
      {
        code: 'GROUP_UPDATE_PERMISSION_REQUIRED',
        message: 'Insufficient permissions to update user groups',
      },
      { status: 403 }
    );
  }

  const actorAuthUid = await resolveRequestActorAuthUid(request);
  if (!actorAuthUid)
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (
    !(await canReachGroupForMemberChange(
      request,
      permissions,
      groupId,
      actorAuthUid
    ))
  ) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  const sbAdmin = await createAdminClient();
  const { data: deletedMember, error } = await sbAdmin
    .schema('private')
    .rpc('admin_delete_workspace_user_group_member_with_audit_actor', {
      p_ws_id: wsId,
      p_group_id: groupId,
      p_user_id: userId,
      p_actor_auth_uid: actorAuthUid,
    });

  if (error) {
    console.error('Error removing group member:', error);
    const refusal = memberChangeRefusal(error);
    if (refusal) return NextResponse.json(refusal, { status: 403 });
    return NextResponse.json(
      { message: 'Error removing group member' },
      { status: 500 }
    );
  }
  if (!deletedMember) {
    return NextResponse.json(
      { message: 'Group member not found' },
      { status: 404 }
    );
  }

  revalidateUserGroupCache(groupId);
  return NextResponse.json({ message: 'success' });
}
