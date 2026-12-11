import type { SupabaseClient } from '@tuturuuu/supabase';

/**
 * Calendar event reads and writes fenced to one workspace. Schedulers run on
 * service-role clients (admin routes and app-session admission), so the ws_id
 * filter inside each query is the boundary. A shared task or habit can link
 * events in other members' workspaces; those rows are never returned or
 * touched. The code-side ws_id check is a second layer.
 */

type LinkTable = 'task_calendar_events' | 'habit_calendar_events';

const LINK_OWNER_COLUMN = {
  task_calendar_events: 'task_id',
  habit_calendar_events: 'habit_id',
} as const satisfies Record<LinkTable, string>;

type LinkedEventRow = {
  event_id: string;
  workspace_calendar_events?: { ws_id?: string | null } | null;
};

type ScopeError = { message: string } | null;

/** Future events in `wsId` linked to a task or habit. */
export async function fetchFutureLinkedEventIds(
  supabase: SupabaseClient,
  wsId: string,
  table: LinkTable,
  ownerId: string,
  options: { after: Date; unlockedOnly?: boolean }
): Promise<{ eventIds: string[]; error: ScopeError }> {
  let query = (supabase as any)
    .from(table)
    .select(
      'event_id, workspace_calendar_events!inner(ws_id, start_at, locked)'
    )
    .eq(LINK_OWNER_COLUMN[table], ownerId)
    .eq('workspace_calendar_events.ws_id', wsId)
    .gt('workspace_calendar_events.start_at', options.after.toISOString());
  if (options.unlockedOnly) {
    query = query.eq('workspace_calendar_events.locked', false);
  }

  const { data, error } = await query;
  if (error) return { eventIds: [], error };

  const eventIds = ((data ?? []) as LinkedEventRow[])
    .filter((link) => link.workspace_calendar_events?.ws_id === wsId)
    .map((link) => link.event_id);
  return { eventIds, error: null };
}

/** Deletes events by id, only those that belong to `wsId`. */
export async function deleteWorkspaceEvents(
  supabase: SupabaseClient,
  wsId: string,
  eventIds: string[]
): Promise<{ error: ScopeError }> {
  if (eventIds.length === 0) return { error: null };
  const { error } = await supabase
    .from('workspace_calendar_events')
    .delete()
    .eq('ws_id', wsId)
    .in('id', eventIds);
  return { error };
}

/** Renames one event, only if it belongs to `wsId`. */
export async function updateWorkspaceEventTitle(
  supabase: SupabaseClient,
  wsId: string,
  eventId: string,
  title: string
): Promise<{ error: ScopeError }> {
  const { error } = await supabase
    .from('workspace_calendar_events')
    .update({ title })
    .eq('ws_id', wsId)
    .eq('id', eventId);
  return { error };
}
