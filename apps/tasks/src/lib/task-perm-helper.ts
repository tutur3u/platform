import type { SupabaseClient, SupabaseUser } from '@tuturuuu/supabase';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';

export type TaskShareAccessResult =
  | {
      success: true;
      data: {
        /** Server access, for what the checks above allow. */
        sbAdmin: TypedSupabaseClient;
        boardId: string;
        supabase: SupabaseClient;
        user: SupabaseUser;
        normalizedWsId: string;
        taskId: string;
      };
    }
  | { success: false; response: NextResponse };

export async function verifyTaskShareAccess(
  wsId: string,
  taskId: string
): Promise<TaskShareAccessResult> {
  const { user, authError, supabase } = await resolveAuthenticatedSessionUser();

  if (authError || !user || !supabase) {
    return {
      success: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }
  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  if (!normalizedWsId || !validate(normalizedWsId) || !validate(taskId)) {
    return {
      success: false,
      response: NextResponse.json(
        { error: 'Invalid workspace or task ID' },
        { status: 400 }
      ),
    };
  }

  // Verify workspace access
  const memberCheck = await verifyWorkspaceMembershipType({
    wsId: normalizedWsId,
    userId: user.id,
    supabase,
  });

  if (memberCheck.error === 'membership_lookup_failed') {
    return {
      success: false,
      response: NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      ),
    };
  }

  if (!memberCheck.ok) {
    return {
      success: false,
      response: NextResponse.json(
        { error: "You don't have access to this workspace" },
        { status: 403 }
      ),
    };
  }

  // Tasks are read with server access for every kind of session. Membership is
  // settled above, and the task must sit on a board of that workspace.
  const sbAdmin = await createAdminClient({ noCookie: true });
  const { data: task, error: taskError } = await sbAdmin
    .from('tasks')
    .select(
      `
      id,
      task_lists!inner (
        id,
        workspace_boards!inner (
          id,
          ws_id
        )
      )
    `
    )
    .eq('id', taskId)
    .maybeSingle();

  if (taskError) {
    return {
      success: false,
      response: NextResponse.json(
        { error: 'Failed to verify task access' },
        { status: 500 }
      ),
    };
  }

  const board = task?.task_lists?.workspace_boards;
  if (!board || board.ws_id !== normalizedWsId) {
    return {
      success: false,
      response: NextResponse.json(
        { error: 'Task not found in this workspace' },
        { status: 404 }
      ),
    };
  }

  return {
    success: true,
    data: {
      boardId: board.id,
      normalizedWsId,
      sbAdmin,
      supabase,
      taskId,
      user,
    },
  };
}

export async function verifyTaskSharingEnabled(
  supabase: SupabaseClient,
  taskId: string
) {
  const { data: enabled, error } = await supabase.rpc(
    'is_task_sharing_enabled',
    {
      p_task_id: taskId,
    }
  );
  if (error || enabled !== true) {
    return NextResponse.json(
      {
        error: error
          ? 'Failed to verify task sharing'
          : 'Task sharing is disabled',
      },
      { status: error ? 500 : 403 }
    );
  }
  return null;
}
