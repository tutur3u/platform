import {
  canReachGroupForMemberChange,
  getGroupRouteReadScope,
} from '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { revalidateUserGroupCache } from '@tuturuuu/users-core/lib/user-groups/revalidate';
import { getUserGroupRoutePermissions } from '@tuturuuu/users-core/lib/user-groups/route-auth';
import {
  hasUserGroupInWorkspace,
  resolveRequestActorAuthUid,
  resolveUserGroupRouteWorkspaceId,
} from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { getGroupMembersPage } from '@tuturuuu/users-core/lib/user-groups/server-data';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const UpsertGroupMembersSchema = z.object({
  memberIds: z.array(z.string().uuid()).min(1),
  role: z.enum(['STUDENT', 'TEACHER']).default('STUDENT'),
});

interface Params {
  params: Promise<{
    groupId: string;
    wsId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const { groupId, wsId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);
  const { searchParams } = new URL(req.url);
  const offset = Number.parseInt(searchParams.get('offset') ?? '0', 10);
  const limit = Number.parseInt(searchParams.get('limit') ?? '10', 10);
  const namesOnly = searchParams.get('fields') === 'names';

  // Check permissions
  const permissions = await getUserGroupRoutePermissions(wsId, req);
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const accessibleGroupIds = await getGroupRouteReadScope(req, permissions);
  if (accessibleGroupIds?.length === 0) {
    return NextResponse.json(
      { message: 'Insufficient permissions to view user groups' },
      { status: 403 }
    );
  }
  const canViewPersonalInfo = permissions.containsPermission(
    'view_users_private_info'
  );
  const canViewPublicInfo = permissions.containsPermission(
    'view_users_public_info'
  );

  if (accessibleGroupIds && !accessibleGroupIds.includes(groupId)) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  const sbAdmin = await createAdminClient();
  const groupExists = await hasUserGroupInWorkspace({
    sbAdmin,
    wsId: normalizedWsId,
    groupId,
  });

  if (!groupExists) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  try {
    const page = await getGroupMembersPage({
      sbAdmin,
      wsId: normalizedWsId,
      groupId,
      offset,
      limit,
      canViewPersonalInfo,
      canViewPublicInfo,
      namesOnly,
    });

    return NextResponse.json(page);
  } catch (error) {
    console.error('Error fetching group members:', error);
    return NextResponse.json(
      { message: 'Error fetching group members' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request, { params }: Params) {
  const { groupId, wsId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);

  // Check permissions
  const permissions = await getUserGroupRoutePermissions(wsId, req);
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const canManageCourses = permissions.containsPermission('manage_courses');
  const canUpdateUserGroups =
    permissions.containsPermission('update_user_groups');
  if (!canManageCourses && !canUpdateUserGroups) {
    return NextResponse.json(
      { message: 'Insufficient permissions to update user groups' },
      { status: 403 }
    );
  }

  const data = UpsertGroupMembersSchema.safeParse(await req.json());

  if (!data.success) {
    return NextResponse.json(
      { message: 'Invalid request', errors: data.error.issues },
      { status: 400 }
    );
  }

  if (data.data.role !== 'STUDENT' && !canManageCourses) {
    return NextResponse.json(
      {
        message:
          'Course management permission is required to assign group managers or teachers',
      },
      { status: 403 }
    );
  }

  const actorAuthUid = await resolveRequestActorAuthUid(req);
  if (!actorAuthUid)
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (
    !(await canReachGroupForMemberChange(
      req,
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
  const { error: groupError } = await sbAdmin
    .schema('private')
    .rpc('admin_upsert_workspace_user_group_members_with_audit_actor', {
      p_ws_id: normalizedWsId,
      p_group_id: groupId,
      p_user_ids: data.data.memberIds,
      p_role: data.data.role,
      p_actor_auth_uid: actorAuthUid,
    });

  if (groupError) {
    console.error('Error adding new members to group:', groupError);
    if (groupError.code === '42501') {
      const errorMessage = groupError.message ?? '';
      if (errorMessage.includes('user_group_member_workspace_mismatch')) {
        return NextResponse.json(
          { message: 'Selected users do not belong to this workspace' },
          { status: 403 }
        );
      }
      if (errorMessage.includes('user_group_not_found')) {
        return NextResponse.json(
          { message: 'Workspace user group not found or inaccessible' },
          { status: 403 }
        );
      }
      return NextResponse.json(
        {
          message:
            'Course management permission is required to update published or course group rosters and teacher assignments',
        },
        { status: 403 }
      );
    }
    return NextResponse.json(
      { message: 'Error adding new members to group' },
      { status: 500 }
    );
  }

  revalidateUserGroupCache(groupId);
  return NextResponse.json({ message: 'success' });
}
