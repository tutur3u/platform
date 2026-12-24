import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type TaskCalendarEvent = {
  id: string;
  start_at: string;
  end_at: string;
  ws_id: string;
};

type LinkRow = {
  workspace_calendar_events?: TaskCalendarEvent | null;
};

interface TaskScope {
  taskId: string;
  /** The workspace of the task's board. */
  taskWsId: string;
}

const EVENT_COLUMNS = 'id, start_at, end_at, ws_id';

/** Logs a failed query without any content, and says whether it succeeded. */
function succeeded(
  error: { code?: string } | null | undefined,
  message: string,
  taskId: string
) {
  if (error) console.error(message, { code: error.code, taskId });
  return !error;
}

/**
 * The personal workspaces among `wsIds` whose owner planned this task.
 *
 * Planning a task stores scheduling settings for the person who plans it, and
 * nobody else can write them. A failed lookup returns null.
 */
async function loadPlannersCalendars(
  sbAdmin: TypedSupabaseClient,
  taskId: string,
  wsIds: string[]
) {
  const message = 'Task calendar events were kept: owner lookup failed';
  const { data: workspaces, error: workspaceError } = await sbAdmin
    .from('workspaces')
    .select('id, creator_id')
    .in('id', wsIds)
    .eq('personal', true);
  if (!succeeded(workspaceError, message, taskId)) return null;
  const owners = (workspaces ?? []).flatMap(({ id, creator_id }) =>
    creator_id ? [{ id, ownerId: creator_id }] : []
  );
  if (owners.length === 0) return new Set<string>();

  const { data: settings, error: settingsError } = await sbAdmin
    .from('task_user_scheduling_settings')
    .select('user_id')
    .eq('task_id', taskId)
    .in(
      'user_id',
      owners.map(({ ownerId }) => ownerId)
    );
  if (!succeeded(settingsError, message, taskId)) return null;

  const planners = new Set((settings ?? []).map((row) => row.user_id));
  return new Set(
    owners.filter(({ ownerId }) => planners.has(ownerId)).map(({ id }) => id)
  );
}

/**
 * The calendar events that belong to a task, and whether every lookup worked.
 *
 * An event can name the task itself or be linked to it. Either way it counts
 * only in the task's own workspace or in the personal calendar of someone who
 * planned the task.
 */
export async function loadTaskCalendarEvents(
  sbAdmin: TypedSupabaseClient,
  { taskId, taskWsId }: TaskScope
): Promise<{ complete: boolean; events: TaskCalendarEvent[] }> {
  const [direct, linked] = await Promise.all([
    sbAdmin
      .from('workspace_calendar_events')
      .select(EVENT_COLUMNS)
      .eq('task_id', taskId),
    sbAdmin
      .from('task_calendar_events')
      .select(`event_id, workspace_calendar_events (${EVENT_COLUMNS})`)
      .eq('task_id', taskId),
  ]);
  const read = [direct, linked].map(({ error }) =>
    succeeded(error, 'Task calendar events were kept: lookup failed', taskId)
  );

  const found = new Map<string, TaskCalendarEvent>();
  for (const event of [
    ...((direct.data as TaskCalendarEvent[] | null) ?? []),
    ...((linked.data as unknown as LinkRow[] | null) ?? []).map(
      (link) => link.workspace_calendar_events
    ),
  ]) {
    if (event?.id && event.ws_id) found.set(event.id, event);
  }

  const events = [...found.values()];
  const elsewhere = new Set(
    events.map((event) => event.ws_id).filter((wsId) => wsId !== taskWsId)
  );
  const calendars =
    elsewhere.size > 0
      ? await loadPlannersCalendars(sbAdmin, taskId, [...elsewhere])
      : new Set<string>();

  return {
    complete: read.every(Boolean) && calendars !== null,
    events: events.filter(
      ({ ws_id }) => ws_id === taskWsId || calendars?.has(ws_id)
    ),
  };
}

/** Deletes events with their links. A link stays if its event could not go. */
export async function deleteTaskCalendarEvents(
  sbAdmin: TypedSupabaseClient,
  taskId: string,
  eventIds: string[]
) {
  if (eventIds.length === 0) return true;
  const { error: eventError } = await sbAdmin
    .from('workspace_calendar_events')
    .delete()
    .in('id', eventIds);
  if (!succeeded(eventError, 'Task calendar events: delete failed', taskId)) {
    return false;
  }
  const { error: linkError } = await sbAdmin
    .from('task_calendar_events')
    .delete()
    .in('event_id', eventIds);
  return succeeded(linkError, 'Task calendar links: delete failed', taskId);
}

/**
 * Deletes the events of a task and all its links to other events.
 *
 * Returns false when something could not be read or deleted. The links that
 * are left then allow another try.
 */
export async function removeTaskCalendarEvents(
  sbAdmin: TypedSupabaseClient,
  scope: TaskScope
) {
  const { complete, events } = await loadTaskCalendarEvents(sbAdmin, scope);
  const deleted = await deleteTaskCalendarEvents(
    sbAdmin,
    scope.taskId,
    events.map((event) => event.id)
  );
  if (!complete || !deleted) return false;

  const { error } = await sbAdmin
    .from('task_calendar_events')
    .delete()
    .eq('task_id', scope.taskId);
  return succeeded(error, 'Task calendar links: delete failed', scope.taskId);
}
