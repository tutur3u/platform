import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { z } from 'zod';

/**
 * Keeps the requested assignees who are members of the workspace, the same
 * rule as normal task creation. Returns `null` when the lookup fails.
 */
export async function loadJournalAssigneeIds(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  requestedIds: readonly string[] | undefined
): Promise<string[] | null> {
  const ids = [...new Set(requestedIds ?? [])].filter(
    (id) => z.guid().safeParse(id).success
  );
  if (ids.length === 0) return [];

  const { data: members, error } = await sbAdmin
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .in('user_id', ids);
  if (error) {
    console.error('Error validating journal assignees:', error);
    return null;
  }

  const memberIds = new Set((members ?? []).map(({ user_id }) => user_id));
  return ids.filter((id) => memberIds.has(id));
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
