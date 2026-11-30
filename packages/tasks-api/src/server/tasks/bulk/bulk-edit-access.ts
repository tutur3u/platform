import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import {
  guestWorkspaceResourcesDenied,
  requireTaskEditAccess,
  taskMoveTargetError,
} from '../task-edit-policy';
import { isArchivedTaskList } from '../task-policy-rules';

export type BulkTargetListRow = {
  id: string;
  board_id: string;
  status: string | null;
  archived: boolean | null;
  deleted: boolean | null;
  workspace_boards: { ws_id: string } | null;
};

type BulkOperationScope =
  | { type: 'move_to_list'; listId: string; targetBoardId?: string }
  | { type: 'update_fields'; updates: { deleted?: boolean } }
  | { type: string };

type BulkTaskScope = {
  task_lists: { board_id: string } | null;
};

/**
 * Bulk operations that change workspace labels or projects, which guests may
 * not do. PUT accepts an empty `label_ids` or `project_ids` from a guest
 * because its body carries the whole edit form, and it ignores those fields
 * for guests. `clear_labels` and `clear_projects` are explicit operations
 * whose only effect is that change, so bulk refuses them instead of reporting
 * a clear that did not happen.
 */
const GUEST_DENIED_OPERATIONS = new Set([
  'add_label',
  'remove_label',
  'clear_labels',
  'add_project',
  'remove_project',
  'clear_projects',
]);

function isGuestDeniedOperation(operation: BulkOperationScope) {
  if (operation.type === 'update_fields' && 'updates' in operation) {
    return operation.updates.deleted !== undefined;
  }
  return GUEST_DENIED_OPERATIONS.has(operation.type);
}

export async function loadBulkTargetList(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  operation: BulkOperationScope
): Promise<
  | { targetList: BulkTargetListRow | null; errorResponse: null }
  | { targetList: null; errorResponse: NextResponse }
> {
  if (operation.type !== 'move_to_list' || !('listId' in operation)) {
    return { targetList: null, errorResponse: null };
  }

  const { data: targetList, error } = await sbAdmin
    .from('task_lists')
    .select(
      'id, board_id, status, archived, deleted, workspace_boards!inner(ws_id)'
    )
    .eq('id', operation.listId)
    .maybeSingle();

  const fail = (message: string, status: number) => ({
    targetList: null,
    errorResponse: NextResponse.json({ error: message }, { status }),
  });

  if (error) return fail('Failed to load target list', 500);
  if (!targetList || targetList.workspace_boards?.ws_id !== wsId) {
    return fail('Target list not found', 404);
  }
  if (isArchivedTaskList(targetList)) {
    return fail('Target list is archived', 400);
  }
  if (
    operation.targetBoardId &&
    operation.targetBoardId !== targetList.board_id
  ) {
    return fail('Target list does not belong to target board', 400);
  }

  return {
    targetList: targetList as BulkTargetListRow,
    errorResponse: null,
  };
}

/**
 * Applies the task edit policy to every board the loaded tasks belong to,
 * before any write. Returns the first refusal, or null when every task may be
 * edited by this operation.
 */
export async function authorizeBulkTaskEdits({
  operation,
  sbAdmin,
  supabase,
  targetList,
  tasks,
  user,
  wsId,
}: {
  operation: BulkOperationScope;
  sbAdmin: TypedSupabaseClient;
  supabase: TypedSupabaseClient;
  targetList: BulkTargetListRow | null;
  tasks: BulkTaskScope[];
  user: SupabaseUser;
  wsId: string;
}) {
  const boardIds = [
    ...new Set(
      tasks
        .map((task) => task.task_lists?.board_id)
        .filter((boardId): boardId is string => Boolean(boardId))
    ),
  ];
  const results = await Promise.all(
    boardIds.map((boardId) =>
      requireTaskEditAccess({ boardId, sbAdmin, supabase, user, wsId })
    )
  );

  for (const [index, result] of results.entries()) {
    if ('error' in result) return result.error;
    const { access } = result;
    if (access.mode === 'guest' && isGuestDeniedOperation(operation)) {
      return guestWorkspaceResourcesDenied();
    }
    if (targetList) {
      const moveError = taskMoveTargetError({
        access,
        sourceBoardId: boardIds[index],
        targetList,
      });
      if (moveError) return moveError;
    }
  }

  return null;
}
