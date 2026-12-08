import { ListTodo } from '@tuturuuu/icons';
import { listMeetWorkspaceItems } from '@tuturuuu/internal-api/meet-call';
import type { WorkspaceItemAdapter } from '../adapters';
import type { WorkspaceItemPickerRow } from '../types';

/** Tasks shares single tasks; their deep link opens the task on its board. */
export const tasksAdapter: WorkspaceItemAdapter = {
  app: 'tasks',
  labelKey: 'tasks',
  icon: ListTodo,
  list: async ({ meetingId, q, cursor, signal }) => {
    const page = await listMeetWorkspaceItems(
      meetingId,
      { app: 'tasks', kind: 'task', q, cursor },
      undefined,
      signal
    );
    return {
      wsId: page.wsId,
      choices: page.rows.map((row: WorkspaceItemPickerRow) => ({
        itemKind: 'task' as const,
        row,
      })),
      nextCursor: page.nextCursor,
    };
  },
  toMetadata: ({ row }, wsId) => ({
    app: 'tasks',
    itemKind: 'task',
    wsId,
    itemId: row.itemId,
  }),
};
