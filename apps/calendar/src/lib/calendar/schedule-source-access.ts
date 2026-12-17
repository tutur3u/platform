import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';

/**
 * Which tasks and habits a caller may link to calendar events.
 *
 * Link rows are written with the service role, so row-level security does
 * not check that a task or habit id from the request is one the caller may
 * use. A task belongs to the workspace of its board; a habit to its
 * `ws_id`. The caller may link it when they can read that workspace's tasks
 * (`canReadWorkspaceTasks`): any member row, or the creator of a personal
 * workspace. A personal calendar can therefore schedule tasks from the
 * caller's other workspaces.
 *
 * Without a user (the cron-secret path), only sources of the scheduled
 * workspace itself are accepted.
 *
 * An unknown id and an id the caller may not use both come back as absent,
 * so the caller cannot tell them apart. A failed lookup throws.
 */
export interface ScheduleSourceAccessInput {
  sbAdmin: TypedSupabaseClient;
  /** The signed-in caller, or null for the cron-secret path. */
  userId: string | null;
  /** The workspace whose calendar receives the events. */
  wsId: string;
}

type TaskWorkspaceRow = {
  id: string;
  task_lists?: { workspace_boards?: { ws_id?: string | null } | null } | null;
};

function workspaceReader({ sbAdmin, userId, wsId }: ScheduleSourceAccessInput) {
  const answers = new Map<string, Promise<boolean>>();
  return (sourceWsId: string) => {
    if (!userId) return Promise.resolve(sourceWsId === wsId);
    let answer = answers.get(sourceWsId);
    if (!answer) {
      answer = canReadWorkspaceTasks(sbAdmin, userId, sourceWsId);
      answers.set(sourceWsId, answer);
    }
    return answer;
  };
}

async function keepReadable(
  input: ScheduleSourceAccessInput,
  rows: Array<{ id: string; wsId: string | null | undefined }>
) {
  const canRead = workspaceReader(input);
  const allowed = new Set<string>();
  for (const row of rows) {
    if (row.wsId && (await canRead(row.wsId))) allowed.add(row.id);
  }
  return allowed;
}

/** The workspace of each existing task that sits on a board. */
export async function loadTaskWorkspaces(
  sbAdmin: TypedSupabaseClient,
  taskIds: readonly string[]
) {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return [];
  const { data, error } = await sbAdmin
    .from('tasks')
    .select('id, task_lists!inner(workspace_boards!inner(ws_id))')
    .in('id', ids);
  if (error) throw error;
  return ((data as unknown as TaskWorkspaceRow[] | null) ?? []).map((row) => ({
    id: row.id,
    wsId: row.task_lists?.workspace_boards?.ws_id ?? null,
  }));
}

/** The subset of `taskIds` the caller may link. */
export async function accessibleTaskIds(
  input: ScheduleSourceAccessInput,
  taskIds: readonly string[]
) {
  return keepReadable(input, await loadTaskWorkspaces(input.sbAdmin, taskIds));
}

/** The subset of `habitIds` the caller may link. */
export async function accessibleHabitIds(
  input: ScheduleSourceAccessInput,
  habitIds: readonly string[]
) {
  const ids = [...new Set(habitIds)];
  if (ids.length === 0) return new Set<string>();
  const { data, error } = await input.sbAdmin
    .from('workspace_habits')
    .select('id, ws_id')
    .in('id', ids);
  if (error) throw error;
  return keepReadable(
    input,
    (data ?? []).map((row) => ({ id: row.id, wsId: row.ws_id }))
  );
}

/**
 * The preview events whose task or habit the caller may link. Events of
 * other types carry no link and are kept.
 */
export async function filterLinkablePreviewEvents<
  T extends { type: string; source_id: string },
>(input: ScheduleSourceAccessInput, events: readonly T[]) {
  const sourceIds = (type: string) =>
    events
      .filter(
        (event) => event.type === type && typeof event.source_id === 'string'
      )
      .map((event) => event.source_id);
  const [tasks, habits] = await Promise.all([
    accessibleTaskIds(input, sourceIds('task')),
    accessibleHabitIds(input, sourceIds('habit')),
  ]);
  const kept = events.filter((event) =>
    event.type === 'task'
      ? tasks.has(event.source_id)
      : event.type === 'habit'
        ? habits.has(event.source_id)
        : true
  );
  return { kept, dropped: events.length - kept.length };
}
