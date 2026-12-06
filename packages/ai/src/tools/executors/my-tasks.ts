import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';
import type { MiraToolContext } from '../mira-tools';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';
import { executeTaskDashboard } from './task-dashboard';

type RpcTask = {
  task_id: string;
  task_name: string;
  task_priority: string | null;
  task_end_date: string | null;
  task_completed_at: string | null;
  task_closed_at: string | null;
};

const mapTask = (t: RpcTask) => ({
  id: t.task_id,
  name: t.task_name,
  priority: t.task_priority,
  dueDate: t.task_end_date,
});

export async function executeGetMyTasks(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  if (ctx.requestHeaders) return executeTaskDashboard(args, ctx);
  const { userId, supabase } = ctx;
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  const category = ((args.category ?? args.status) as string) || 'all';

  // A service-role client skips the RPC's own workspace check; a failed
  // lookup denies like a refusal so the reply reveals nothing.
  const canRead = await canReadWorkspaceTasks(
    ctx.adminSupabase ?? supabase,
    userId,
    wsId
  ).catch(() => false);
  if (!canRead) return { error: 'Tasks are not available for this workspace' };

  const { data: tasks, error } = await supabase.rpc(
    'get_user_accessible_tasks',
    {
      p_user_id: userId,
      p_ws_id: wsId,
      p_include_deleted: false,
      p_list_statuses: ['not_started', 'active', 'done'],
    }
  );

  if (error) return { error: error.message };

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(now);
  todayEnd.setHours(23, 59, 59, 999);

  const active = ((tasks as RpcTask[]) || []).filter(
    (t) => !t.task_completed_at && !t.task_closed_at
  );

  const overdue = active
    .filter((t) => t.task_end_date && t.task_end_date < now.toISOString())
    .map(mapTask)
    .slice(0, 30);

  const today = active
    .filter(
      (t) =>
        t.task_end_date &&
        t.task_end_date >= todayStart.toISOString() &&
        t.task_end_date <= todayEnd.toISOString()
    )
    .map(mapTask)
    .slice(0, 30);

  const upcoming = active
    .filter((t) => !t.task_end_date || t.task_end_date > todayEnd.toISOString())
    .map(mapTask)
    .slice(0, 30);

  const result: Record<string, unknown> = { totalActive: active.length };
  if (category === 'all' || category === 'overdue')
    result.overdue = { count: overdue.length, tasks: overdue };
  if (category === 'all' || category === 'today')
    result.today = { count: today.length, tasks: today };
  if (category === 'all' || category === 'upcoming')
    result.upcoming = { count: upcoming.length, tasks: upcoming };
  return result;
}
