import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';

const MAX_JOURNAL_ASSIGNEES = 100;

export const journalAssigneeIdsSchema = z
  .array(z.guid())
  .max(MAX_JOURNAL_ASSIGNEES);

/**
 * Checks that every requested assignee is a member of the workspace. A request
 * that names anyone else is refused, so nobody is dropped without a message.
 */
export async function loadJournalAssigneeIds(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  requestedIds: readonly string[] | undefined
) {
  const assigneeIds = [
    ...new Set((requestedIds ?? []).map((id) => id.toLowerCase())),
  ];
  if (assigneeIds.length === 0) return { kind: 'ok' as const, assigneeIds };

  const { data: members, error } = await sbAdmin
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .in('user_id', assigneeIds);
  if (error) {
    console.error('Error validating journal assignees:', error);
    return {
      kind: 'error' as const,
      status: 500,
      body: { error: 'Failed to validate task assignees' },
    };
  }

  const memberIds = new Set((members ?? []).map(({ user_id }) => user_id));
  if (assigneeIds.some((id) => !memberIds.has(id))) {
    return {
      kind: 'error' as const,
      status: 400,
      body: { error: 'Invalid assignee IDs provided' },
    };
  }
  return { kind: 'ok' as const, assigneeIds };
}

/** Assigns every created task to every assignee. */
export async function assignJournalTasks(
  sbAdmin: TypedSupabaseClient,
  tasks: readonly { id: string }[],
  assigneeIds: readonly string[]
) {
  if (tasks.length === 0 || assigneeIds.length === 0) return;
  const { error } = await sbAdmin
    .from('task_assignees')
    .insert(
      tasks.flatMap((task) =>
        assigneeIds.map((userId) => ({ task_id: task.id, user_id: userId }))
      )
    );
  if (error) console.error('Error assigning users to tasks:', error);
}
