import { FileSpreadsheet } from '@tuturuuu/icons';
import { listMeetWorkspaceItems } from '@tuturuuu/internal-api/meet-call';
import type { WorkspaceItemAdapter } from '../adapters';
import type { WorkspaceItemPickerRow } from '../types';

/**
 * Sheets shares office spreadsheets; the route lists them only while the
 * workspace has Sheets on.
 */
export const sheetsAdapter: WorkspaceItemAdapter = {
  app: 'sheets',
  labelKey: 'sheets',
  icon: FileSpreadsheet,
  list: async ({ meetingId, q, cursor, signal }) => {
    const page = await listMeetWorkspaceItems(
      meetingId,
      { app: 'sheets', kind: 'sheet', q, cursor },
      undefined,
      signal
    );
    return {
      wsId: page.wsId,
      choices: page.rows.map((row: WorkspaceItemPickerRow) => ({
        itemKind: 'sheet' as const,
        row,
      })),
      nextCursor: page.nextCursor,
    };
  },
  toMetadata: ({ row }, wsId) => ({
    app: 'sheets',
    itemKind: 'sheet',
    wsId,
    itemId: row.itemId,
  }),
};
