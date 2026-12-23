import type { RecordedQuery } from './fake-supabase';

/** The column of each table that a read has to match with the workspace. */
const FENCE: Record<string, string> = {
  habit_calendar_events: 'workspace_calendar_events.ws_id',
  habit_skipped_occurrences: 'ws_id',
  task_calendar_events: 'workspace_calendar_events.ws_id',
  workspace_calendar_events: 'ws_id',
  workspace_calendar_hour_settings: 'ws_id',
  workspace_habits: 'ws_id',
  workspace_scheduling_metadata: 'ws_id',
  workspaces: 'id',
};

/** The reads of workspace-owned tables that do not match `wsId`. */
export function readsOutsideWorkspace(reads: RecordedQuery[], wsId: string) {
  return reads.filter(({ filters, table }) => {
    const fence = JSON.stringify(['eq', FENCE[table], wsId]);
    return FENCE[table] && !filters.some((f) => JSON.stringify(f) === fence);
  });
}

/**
 * A personal calendar plans tasks of several workspaces. These are the reads
 * with which the task loader asks whether the user may read the tasks of each.
 */
export function taskAccessChecks(wsIds: string[]): RecordedQuery[] {
  return wsIds.map((id) => ({
    table: 'workspaces',
    action: 'select',
    columns: 'personal, creator_id',
    filters: [['eq', 'id', id]],
  }));
}
