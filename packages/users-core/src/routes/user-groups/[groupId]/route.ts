import { getGroupRouteReadScope } from '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  endsBeforeStart,
  isPhoneRequest,
  withoutUntouchedClassDates,
} from '@tuturuuu/users-core/lib/user-groups/phone-request';
import { revalidateUserGroupCache } from '@tuturuuu/users-core/lib/user-groups/revalidate';
import { getUserGroupRoutePermissions } from '@tuturuuu/users-core/lib/user-groups/route-auth';
import {
  resolveRequestActorAuthUid,
  resolveUserGroupRouteWorkspaceId,
} from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { listUserGroupSessionDates } from '@tuturuuu/users-core/lib/user-groups/session-schedule';
import {
  MAX_MEDIUM_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { z } from 'zod';

// Schedule pickers send calendar days. UTC midnight is the date-only
// convention recognized by classDay and the tuition calculation.
const classDate = z
  .union([
    z.string().datetime(),
    z.iso.date().transform((day) => `${day}T00:00:00.000Z`),
  ])
  .refine((date) => !date.startsWith('0000-'))
  .nullish();

const UpdateUserGroupSchema = z
  .object({
    name: z.string().max(MAX_NAME_LENGTH).min(1).optional(),
    is_guest: z.boolean().nullable().optional(),
    starting_date: classDate,
    ending_date: classDate,
    notes: z.string().max(MAX_MEDIUM_TEXT_LENGTH).nullable().optional(),
    description: z.string().max(MAX_MEDIUM_TEXT_LENGTH).nullable().optional(),
    archived: z.boolean().optional(),
    is_course_published: z.boolean().optional(),
    // Phone apps that send a class date only when someone changed it.
    changed_dates_only: z.boolean().optional(),
  })
  .refine(
    (data) => {
      if (data.starting_date && data.ending_date) {
        return new Date(data.ending_date) >= new Date(data.starting_date);
      }
      return true;
    },
    {
      message: 'End date must be after or equal to start date',
      path: ['ending_date'],
    }
  );

interface Params {
  params: Promise<{
    wsId: string;
    groupId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const { wsId, groupId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);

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

  if (accessibleGroupIds && !accessibleGroupIds.includes(groupId)) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  const sbAdmin = await createAdminClient();
  const { data, error } = await sbAdmin
    .from('workspace_user_groups')
    .select('id, name, starting_date, ending_date')
    .eq('ws_id', normalizedWsId)
    .eq('id', groupId)
    .maybeSingle();

  if (error) {
    console.error('Error fetching workspace user group:', error);
    return NextResponse.json(
      { message: 'Error fetching workspace user group' },
      { status: 500 }
    );
  }

  if (!data) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  const sessions = await listUserGroupSessionDates({
    groupId,
    supabase: sbAdmin,
    wsId: normalizedWsId,
  });

  return NextResponse.json({ data: { ...data, sessions } });
}

export async function PUT(req: Request, { params }: Params) {
  const { wsId, groupId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);

  // Check permissions
  const permissions = await getUserGroupRoutePermissions(wsId, req);
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const { withoutPermission } = permissions;
  if (withoutPermission('update_user_groups')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to update user groups' },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { message: 'Invalid request body' },
      { status: 400 }
    );
  }

  if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    'sessions' in body
  ) {
    return NextResponse.json(
      {
        message:
          'Legacy sessions payloads are no longer accepted. Use the user group sessions API.',
      },
      { status: 400 }
    );
  }

  const data = UpdateUserGroupSchema.safeParse(body);

  if (!data.success) {
    return NextResponse.json(
      { message: 'Invalid data', errors: data.error.issues },
      { status: 400 }
    );
  }

  const sbAdmin = await createAdminClient();
  const actorAuthUid = await resolveRequestActorAuthUid(req);

  const { changed_dates_only: changedDatesOnly, ...sent } = data.data;
  let payload = sent;
  if (
    !changedDatesOnly &&
    (sent.starting_date || sent.ending_date) &&
    isPhoneRequest(req)
  ) {
    const { data: saved, error: savedError } = await sbAdmin
      .from('workspace_user_groups')
      .select(
        'starting_date, ending_date, workspace:workspaces!workspace_user_roles_ws_id_fkey(timezone)'
      )
      .eq('ws_id', normalizedWsId)
      .eq('id', groupId)
      .maybeSingle();
    if (savedError) {
      console.error('Error reading saved class dates:', savedError);
      return NextResponse.json(
        { message: 'Error updating workspace user group' },
        { status: 500 }
      );
    }
    if (saved) {
      const { workspace, ...dates } = saved;
      payload = withoutUntouchedClassDates(sent, dates);
      if (endsBeforeStart(payload, dates, workspace?.timezone)) {
        return NextResponse.json(
          { message: 'End date must be after or equal to start date' },
          { status: 400 }
        );
      }
    }
  }

  const { data: updatedGroup, error } = await sbAdmin
    .schema('private')
    .rpc('admin_update_workspace_user_group_with_audit_actor', {
      p_ws_id: normalizedWsId,
      p_group_id: groupId,
      p_payload: payload,
      p_actor_auth_uid: actorAuthUid ?? undefined,
    });

  if (error) {
    console.error('Error updating workspace user group:', error);
    if (error.code === '42501') {
      return NextResponse.json(
        { message: 'Insufficient permissions to change course visibility' },
        { status: 403 }
      );
    }
    return NextResponse.json(
      { message: 'Error updating workspace user group' },
      { status: 500 }
    );
  }

  if (!updatedGroup) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  revalidateUserGroupCache(groupId);
  return NextResponse.json({ message: 'success' });
}

export async function DELETE(req: Request, { params }: Params) {
  const { wsId, groupId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);

  // Check permissions
  const permissions = await getUserGroupRoutePermissions(wsId, req);
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const { withoutPermission } = permissions;
  if (withoutPermission('delete_user_groups')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to delete user groups' },
      { status: 403 }
    );
  }

  const sbAdmin = await createAdminClient();
  const actorAuthUid = await resolveRequestActorAuthUid(req);

  const { data: deletedGroup, error } = await sbAdmin
    .schema('private')
    .rpc('admin_delete_workspace_user_group_with_audit_actor', {
      p_ws_id: normalizedWsId,
      p_group_id: groupId,
      p_actor_auth_uid: actorAuthUid ?? undefined,
    });

  if (error) {
    console.error('Error deleting workspace user group:', error);
    if (error.code === '42501') {
      return NextResponse.json(
        { message: 'Insufficient permissions to delete this group' },
        { status: 403 }
      );
    }
    return NextResponse.json(
      { message: 'Error deleting workspace user group' },
      { status: 500 }
    );
  }

  if (!deletedGroup) {
    return NextResponse.json(
      { message: 'Workspace user group not found' },
      { status: 404 }
    );
  }

  revalidateUserGroupCache(groupId);
  return NextResponse.json({ message: 'success' });
}
