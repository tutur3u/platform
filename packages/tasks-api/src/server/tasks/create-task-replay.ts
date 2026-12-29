import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { resolveTaskBoardAccess } from '../board-access';
import {
  createdTaskSelect,
  type insertWorkspaceTask,
} from './insert-workspace-task';
import {
  isMissingTaskFleetColumn,
  serializeTaskFleetFields,
  taskFleetClient,
  withTaskFleetColumns,
} from './task-fleet-fields';

type CreatedTask = NonNullable<
  Awaited<ReturnType<typeof insertWorkspaceTask>>['data']
>;

/** A task as the create route answers it. */
export function serializeCreatedTask(data: CreatedTask) {
  return {
    ...serializeTaskFleetFields(data),
    id: data.id,
    display_number: data.display_number,
    name: data.name,
    description: data.description,
    priority: data.priority,
    completed: data.completed,
    start_date: data.start_date,
    end_date: data.end_date,
    estimation_points: data.estimation_points,
    sort_key: data.sort_key,
    created_at: data.created_at,
    list_id: data.list_id,
    board_name: data.task_lists?.workspace_boards?.name,
    ticket_prefix: data.task_lists?.workspace_boards?.ticket_prefix,
    list_name: data.task_lists?.name,
  };
}

const lookupFailed = () =>
  NextResponse.json({ error: 'Failed to create task' }, { status: 500 });

/**
 * The answer for an ID that this person has already created a task with, or
 * null. It is the task as it is now, also when it was moved, edited or put in
 * the trash since then. Nothing in the repeated request is applied.
 *
 * Null also stands for a task that somebody else created, that is in another
 * workspace, or on a board that this person may not open any more. The caller
 * goes on as if there were none, so none of these can be told apart.
 */
export async function findCreatedTask({
  id,
  sbAdmin,
  supabase,
  user,
  wsId,
}: {
  id: string;
  sbAdmin: TypedSupabaseClient;
  supabase: TypedSupabaseClient;
  user: SupabaseUser;
  wsId: string;
}): Promise<NextResponse | null> {
  const load = (includeFleetFields: boolean) =>
    taskFleetClient(sbAdmin)
      .from('tasks')
      .select(
        withTaskFleetColumns(
          `creator_id, deleted_at, ${createdTaskSelect}`,
          includeFleetFields
        )
      )
      .eq('id', id)
      .eq('creator_id', user.id)
      .maybeSingle();

  let { data, error } = await load(true);
  if (error && isMissingTaskFleetColumn(error))
    ({ data, error } = await load(false));
  if (error) {
    console.error('Error looking up a created task:', error);
    return lookupFailed();
  }
  if (!data?.list_id || data.creator_id !== user.id) return null;

  // By its list: a task in the trash is still the one that was created.
  const access = await resolveTaskBoardAccess({
    listId: data.list_id,
    requiredPermission: 'view',
    sbAdmin,
    supabase,
    user,
    wsId,
  });
  if ('error' in access)
    // A fault is not a refusal. The caller may ask again.
    return access.error.status >= 500 ? lookupFailed() : null;
  if (access.wsId !== wsId) return null;

  return NextResponse.json({
    task: { ...serializeCreatedTask(data), deleted_at: data.deleted_at },
  });
}

/** Whether the insert failed because a task with this ID is there already. */
export function isTaskIdTaken(error: unknown) {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === '23505' && String(message).includes('"tasks_pkey"');
}

/** The same for every task that the caller may not know about. */
export function taskIdUnavailable() {
  return NextResponse.json(
    { error: 'Task could not be created', code: 'TASK_ID_UNAVAILABLE' },
    { status: 409 }
  );
}
