import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/** Removes a task whose labels, people or schedule could not be written. */
export async function cleanupCreatedTask(
  sbAdmin: TypedSupabaseClient,
  taskId: string
) {
  const cleanupOperations = [
    sbAdmin
      .from('task_user_scheduling_settings')
      .delete()
      .eq('task_id', taskId),
    sbAdmin.from('task_assignees').delete().eq('task_id', taskId),
    sbAdmin.from('task_project_tasks').delete().eq('task_id', taskId),
    sbAdmin.from('task_labels').delete().eq('task_id', taskId),
  ];

  const cleanupResults = await Promise.all(cleanupOperations);

  for (const result of cleanupResults) {
    if (result.error) {
      console.error(
        'Failed to clean up task relation during rollback:',
        result.error
      );
    }
  }

  const { error: taskCleanupError } = await sbAdmin
    .from('tasks')
    .delete()
    .eq('id', taskId);

  if (taskCleanupError) {
    console.error('Failed to roll back created task:', taskCleanupError);
  }
}
