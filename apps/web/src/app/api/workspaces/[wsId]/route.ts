import {
  MAX_ID_LENGTH,
  MAX_WORKSPACE_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import {
  getPermissions,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import {
  isReservedWorkspaceHandle,
  WORKSPACE_HANDLE_REGEX,
} from '@tuturuuu/utils/workspace-handle';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLegacyHeadHandler } from '@/legacy-api-routes/head';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { withSessionAuth } from '@/lib/api-auth';
import { outcomeResponse } from '@/lib/current-user/context';
import { readWorkspaceForUser } from '@/lib/current-user/workspace';
import { deleteWorkspaceForActor } from '@/lib/workspaces/workspace-deletion';

const UpdateWorkspaceSchema = z.object({
  handle: z.string().trim().min(1).max(MAX_ID_LENGTH).optional(),
  name: z.string().min(1).max(MAX_WORKSPACE_NAME_LENGTH),
});

export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { supabase, user }, { wsId: id }) => {
    await connection();
    const wsId = await normalizeWorkspaceId(id, supabase);

    return outcomeResponse(
      await readWorkspaceForUser({ supabase, user }, wsId)
    );
  },
  {
    allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH,
    cache: { maxAge: 60, swr: 30 },
  }
);

export const HEAD = createLegacyHeadHandler(GET);

export const PUT = withSessionAuth<{ wsId: string }>(
  async (request, { supabase, user }, { wsId: id }) => {
    try {
      const wsId = await normalizeWorkspaceId(id, supabase);

      const { data: workspace, error: workspaceError } = await supabase
        .from('workspaces')
        .select('id, handle, personal, workspace_members!inner(user_id)')
        .eq('id', wsId)
        .eq('workspace_members.user_id', user.id)
        .maybeSingle();

      if (workspaceError) {
        return NextResponse.json(
          { message: 'Error verifying workspace access' },
          { status: 500 }
        );
      }

      if (!workspace) {
        return NextResponse.json(
          { message: 'Workspace access denied' },
          { status: 403 }
        );
      }

      if (!workspace.personal) {
        const permissions = await getPermissions({ wsId, request });

        if (!permissions?.containsPermission('manage_workspace_settings')) {
          return NextResponse.json(
            { message: 'Insufficient permissions to update workspace' },
            { status: 403 }
          );
        }
      }

      const body = await request.json();
      const parsedBody = UpdateWorkspaceSchema.parse(body);
      // A settings form echoes the stored handle during a name edit. That
      // handle is kept as is, even when it predates the format or the reserved
      // list, so only a changed handle is validated and written.
      const requestedHandle = parsedBody.handle?.toLowerCase();
      const nextHandle =
        requestedHandle === workspace.handle?.toLowerCase()
          ? undefined
          : requestedHandle;
      if (nextHandle && !WORKSPACE_HANDLE_REGEX.test(nextHandle)) {
        return NextResponse.json(
          { message: 'Invalid workspace handle' },
          { status: 400 }
        );
      }
      if (nextHandle && isReservedWorkspaceHandle(nextHandle)) {
        return NextResponse.json(
          { message: 'Workspace handle is reserved' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('workspaces')
        .update({
          ...(nextHandle ? { handle: nextHandle } : {}),
          name: parsedBody.name,
        })
        .select('id')
        .eq('id', wsId);

      if (error?.code === '23505') {
        return NextResponse.json(
          { message: 'Workspace handle already exists' },
          { status: 409 }
        );
      }

      if (error) {
        return NextResponse.json(
          { message: 'Error updating workspace' },
          { status: 500 }
        );
      }

      if (!data || data.length === 0) {
        return NextResponse.json(
          { message: 'Workspace not found' },
          { status: 404 }
        );
      }

      return NextResponse.json({ message: 'success' });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { message: 'Invalid request data', errors: error.issues },
          { status: 400 }
        );
      }

      return NextResponse.json(
        { message: 'Error updating workspace' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH }
);

const DeletionConfirmationSchema = z.object({
  confirmation: z.string().trim().min(1).max(MAX_WORKSPACE_NAME_LENGTH),
});

export const DELETE = withSessionAuth<{ wsId: string }>(
  async (request, { supabase, user }, { wsId: id }) => {
    const workspaceId = await normalizeWorkspaceId(id, supabase);
    const body = DeletionConfirmationSchema.safeParse(
      await request.json().catch(() => null)
    );
    const result = await deleteWorkspaceForActor(
      { actorId: user.id, workspaceId, supabase },
      body.data?.confirmation
    );

    return NextResponse.json(result.body, { status: result.status });
  },
  {
    allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH,
    // Each attempt can hold workspace locks for up to the deletion timeout.
    rateLimit: { windowMs: 60000, maxRequests: 5 },
  }
);
