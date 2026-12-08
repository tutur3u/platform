import { CalendarDays } from '@tuturuuu/icons';
import { listMeetWorkspaceItems } from '@tuturuuu/internal-api/meet-call';
import type { WorkspaceItemAdapter } from '../adapters';
import type { WorkspaceItemPickerRow } from '../types';

/**
 * Calendar shares an upcoming event or the workspace agenda. The agenda is
 * the workspace calendar itself, so its item id is the workspace id.
 */
export const calendarAdapter: WorkspaceItemAdapter = {
  app: 'calendar',
  labelKey: 'calendar',
  icon: CalendarDays,
  fixed: [{ itemKind: 'agenda', labelKey: 'agenda' }],
  list: async ({ meetingId, q, cursor, signal }) => {
    const page = await listMeetWorkspaceItems(
      meetingId,
      { app: 'calendar', kind: 'event', q, cursor },
      undefined,
      signal
    );
    return {
      wsId: page.wsId,
      choices: page.rows.map((row: WorkspaceItemPickerRow) => ({
        itemKind: 'event' as const,
        row,
      })),
      nextCursor: page.nextCursor,
    };
  },
  toMetadata: ({ itemKind, row }, wsId) =>
    itemKind === 'agenda'
      ? { app: 'calendar', itemKind: 'agenda', wsId, itemId: wsId }
      : {
          app: 'calendar',
          itemKind: 'event',
          wsId,
          itemId: row.itemId,
          ...(row.date ? { date: row.date } : {}),
        },
};
