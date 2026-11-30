import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { resolveTaskBoardAccess, type TaskBoardAccess } from '../board-access';
import {
  findTaskMoveTargetViolation,
  type TaskListArchiveState,
} from './task-policy-rules';

/**
 * The single edit policy for workspace tasks, used by the task update (PUT),
 * move and bulk routes. Editing requires `manage_projects` in the owning
 * workspace; a caller without it may still edit through an `edit` share on
 * the task's board, in guest mode, which the routes restrict further.
 */
export async function requireTaskEditAccess({
  boardId,
  sbAdmin,
  supabase,
  user,
  wsId,
}: {
  boardId: string | null | undefined;
  sbAdmin: TypedSupabaseClient;
  supabase: TypedSupabaseClient;
  user: SupabaseUser;
  wsId: string;
}): Promise<{ access: TaskBoardAccess } | { error: NextResponse }> {
  const editAccess = await resolveTaskBoardAccess({
    boardId,
    requiredPermission: 'edit',
    sbAdmin,
    supabase,
    user,
    wsId,
  });
  if ('error' in editAccess) return editAccess;
  if (editAccess.wsId !== wsId) {
    return {
      error: NextResponse.json({ error: 'Task not found' }, { status: 404 }),
    };
  }
  return { access: editAccess.access };
}

export function crossBoardMoveUnavailable() {
  return NextResponse.json(
    {
      error: 'Cross-board task moves are temporarily unavailable',
      code: 'TASK_MOVE_SCHEMA_NOT_READY',
    },
    { status: 503, headers: { 'Retry-After': '60' } }
  );
}

export function guestWorkspaceResourcesDenied() {
  return NextResponse.json(
    { error: 'Guests cannot update workspace-only task resources' },
    { status: 403 }
  );
}

/** Response for a refused move into `targetList`, or null when allowed. */
export function taskMoveTargetError(input: {
  access: TaskBoardAccess;
  sourceBoardId: string | null | undefined;
  targetList: TaskListArchiveState & { board_id: string };
}) {
  const violation = findTaskMoveTargetViolation({
    accessMode: input.access.mode,
    sourceBoardId: input.sourceBoardId,
    targetList: input.targetList,
  });
  if (violation === 'archived_list') {
    return NextResponse.json(
      { error: 'Target list is archived' },
      { status: 400 }
    );
  }
  if (violation === 'guest_cross_board') {
    return NextResponse.json(
      { error: 'Guests cannot move tasks outside the shared board' },
      { status: 403 }
    );
  }
  return null;
}
