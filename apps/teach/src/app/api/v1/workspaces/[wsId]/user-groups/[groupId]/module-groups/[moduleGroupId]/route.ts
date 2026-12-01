import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TablesUpdate } from '@tuturuuu/types';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

interface RouteParams {
  groupId: string;
  moduleGroupId: string;
  wsId: string;
}

const RouteParamsSchema = z.object({
  groupId: z.uuid(),
  moduleGroupId: z.uuid(),
  wsId: z.string().min(1),
});

async function validateModuleGroupRouteAccess(
  wsId: string,
  groupId: string,
  userId: string,
  user: SupabaseUser,
  sessionSupabase: Parameters<
    typeof verifyWorkspaceMembershipType
  >[0]['supabase'],
  options?: { requireCourseManagement?: boolean }
) {
  const normalizedWsId = await normalizeWorkspaceId(wsId, sessionSupabase);

  const membership = await verifyWorkspaceMembershipType({
    wsId: normalizedWsId,
    userId,
    supabase: sessionSupabase,
  });

  if (membership.error === 'membership_lookup_failed') {
    return NextResponse.json(
      { message: 'Failed to verify workspace access' },
      { status: 500 }
    );
  }

  if (!membership.ok) {
    return NextResponse.json(
      { message: "You don't have access to this workspace" },
      { status: 403 }
    );
  }

  const permissions = await getPermissions({
    user,
    wsId: normalizedWsId,
  });
  const requiredPermission = options?.requireCourseManagement
    ? 'manage_courses'
    : 'manage_users';
  if (!permissions?.containsPermission(requiredPermission)) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const sbAdmin = await createAdminClient();
  const { data: group, error: groupError } = await sbAdmin
    .from('workspace_user_groups')
    .select('id')
    .eq('id', groupId)
    .eq('ws_id', normalizedWsId)
    .maybeSingle();

  if (groupError) {
    return NextResponse.json(
      { message: 'Failed to validate group' },
      { status: 500 }
    );
  }

  if (!group) {
    return NextResponse.json({ message: 'Group not found' }, { status: 404 });
  }

  return { normalizedWsId, sbAdmin };
}

const UpdateModuleGroupSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    icon: z.string().trim().max(255).nullable().optional(),
    color: z
      .string()
      .trim()
      .max(7)
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

export const PUT = withSessionAuth(
  async (request, context, params: RouteParams | Promise<RouteParams>) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const { wsId, groupId, moduleGroupId } = parsedParams.data;
    const access = await validateModuleGroupRouteAccess(
      wsId,
      groupId,
      context.user.id,
      context.user,
      context.supabase
    );
    if (access instanceof NextResponse) return access;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsed = UpdateModuleGroupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsed.error.issues },
        { status: 400 }
      );
    }

    const { data: existing, error: existingError } = await access.sbAdmin
      .from('workspace_course_module_groups')
      .select('id')
      .eq('id', moduleGroupId)
      .eq('group_id', groupId)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json(
        { message: 'Failed to validate module group' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { message: 'Module group not found' },
        { status: 404 }
      );
    }

    const updatePayload: TablesUpdate<'workspace_course_module_groups'> = {
      ...parsed.data,
      color: parsed.data.color?.toLowerCase(),
    };

    const { data: updated, error } = await access.sbAdmin
      .from('workspace_course_module_groups')
      .update(updatePayload)
      .eq('id', moduleGroupId)
      .eq('group_id', groupId)
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { message: 'Error updating workspace course module group' },
        { status: 500 }
      );
    }

    if (!updated) {
      return NextResponse.json(
        { message: 'Module group not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ message: 'success' });
  },
  { allowAppSessionAuth: true, rateLimit: { maxRequests: 60, windowMs: 60000 } }
);

export const DELETE = withSessionAuth(
  async (_request, context, params: RouteParams | Promise<RouteParams>) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const { wsId, groupId, moduleGroupId } = parsedParams.data;
    const access = await validateModuleGroupRouteAccess(
      wsId,
      groupId,
      context.user.id,
      context.user,
      context.supabase,
      { requireCourseManagement: true }
    );
    if (access instanceof NextResponse) return access;

    const { data: existing, error: existingError } = await access.sbAdmin
      .from('workspace_course_module_groups')
      .select('id')
      .eq('id', moduleGroupId)
      .eq('group_id', groupId)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json(
        { message: 'Failed to validate module group' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { message: 'Module group not found' },
        { status: 404 }
      );
    }

    const { data: deleted, error } = await access.sbAdmin
      .from('workspace_course_module_groups')
      .delete()
      .eq('id', moduleGroupId)
      .eq('group_id', groupId)
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { message: 'Error deleting workspace course module group' },
        { status: 500 }
      );
    }

    if (!deleted) {
      return NextResponse.json(
        { message: 'Module group not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ message: 'success' });
  },
  { allowAppSessionAuth: true, rateLimit: { maxRequests: 60, windowMs: 60000 } }
);
