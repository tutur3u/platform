import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import type { TaskActorRpcArgs } from '@tuturuuu/types/db';
import {
  isTaskBoardCompletedStatus,
  isTaskBoardResolvedStatus,
  isTaskBoardTerminalStatus,
} from '@tuturuuu/utils/task-list-status';
import { runTaskUpdateRpc } from '../require-active-rpc';
import type { BulkTargetListRow } from './bulk-edit-access';

type TaskUpdateRpcJson =
  Database['public']['Functions']['update_task_fields_with_actor']['Args']['p_task_updates'];

export type BulkMoveTask = {
  completed: boolean | null;
  completed_at: string | null;
  closed_at: string | null;
  task_lists: { status: string | null; board_id: string } | null;
};

export type MoveTaskUpdates = {
  list_id: string;
  completed: boolean;
  completed_at: string | null;
  closed_at: string | null;
};

/**
 * Completion fields for a bulk move into `targetList`. `completed` is never
 * null: the task update RPC refuses a null `completed`.
 */
export function buildMoveTaskUpdates(
  operationTimestamp: string,
  task: BulkMoveTask,
  targetList: BulkTargetListRow
): MoveTaskUpdates {
  const sourceStatus = task.task_lists?.status ?? null;
  const targetStatus = targetList.status;
  const sourceIsResolved = isTaskBoardResolvedStatus(sourceStatus);
  const targetIsResolved = isTaskBoardResolvedStatus(targetStatus);
  const sourceIsCompleted = isTaskBoardCompletedStatus(sourceStatus);
  const targetIsCompleted = isTaskBoardCompletedStatus(targetStatus);
  const sourceIsTerminal = isTaskBoardTerminalStatus(sourceStatus);
  const targetIsTerminal = isTaskBoardTerminalStatus(targetStatus);
  const transitioningIntoResolved = !sourceIsResolved && targetIsResolved;
  const transitioningOutOfResolved = sourceIsResolved && !targetIsResolved;

  let closedAt: string | null;
  if (!sourceIsTerminal && targetIsTerminal) {
    closedAt = operationTimestamp;
  } else if (
    targetStatus === 'review' ||
    (sourceIsTerminal && !targetIsTerminal)
  ) {
    closedAt = null;
  } else {
    closedAt = task.closed_at;
  }

  let completed: boolean;
  let completedAt: string | null;

  if (targetStatus === 'review') {
    completed = false;
    completedAt = null;
  } else if (transitioningIntoResolved) {
    completed = true;
    completedAt = targetIsCompleted ? operationTimestamp : task.completed_at;
  } else if (transitioningOutOfResolved) {
    completed = false;
    completedAt = null;
  } else {
    completed = targetIsResolved ? true : (task.completed ?? false);
    completedAt =
      targetIsCompleted && !sourceIsCompleted && !task.completed_at
        ? operationTimestamp
        : task.completed_at;
  }

  return {
    list_id: targetList.id,
    closed_at: closedAt,
    completed,
    completed_at: completedAt,
  };
}

/**
 * Writes one bulk move through `update_task_fields_with_actor`, requiring an
 * active task. A guarded fallback that matches no task reports a conflict.
 *
 * Until migrations 20261201030000 and 20261201030100 apply, the RPC has no
 * trashed-task check and the trigger keeps the source board's number. A
 * cross-board move then writes the row directly, clearing the number and
 * requiring an active task in the authorized source list. A same-board move
 * retries without the flag and keeps its task history.
 */
export function writeBulkTaskMove({
  actorUserId,
  moveUpdates,
  sbAdmin,
  sourceBoardId,
  sourceListId,
  targetList,
  taskId,
}: {
  actorUserId: string;
  moveUpdates: MoveTaskUpdates;
  sbAdmin: TypedSupabaseClient;
  sourceBoardId: string | null | undefined;
  sourceListId: string;
  targetList: BulkTargetListRow;
  taskId: string;
}) {
  const payload: TaskActorRpcArgs<'update_task_fields_with_actor'> = {
    p_task_id: taskId,
    p_task_updates: moveUpdates as TaskUpdateRpcJson,
    p_actor_user_id: actorUserId,
  };
  const crossBoard = !!sourceBoardId && sourceBoardId !== targetList.board_id;

  return runTaskUpdateRpc(
    payload,
    true,
    (args) => sbAdmin.rpc('update_task_fields_with_actor', args),
    crossBoard
      ? async () => {
          const result = await sbAdmin
            .from('tasks')
            .update({ ...moveUpdates, display_number: null })
            .eq('id', taskId)
            .eq('list_id', sourceListId)
            .is('deleted_at', null)
            .select('id');
          return { ...result, conflict: !result.error && !result.data?.length };
        }
      : undefined
  );
}
