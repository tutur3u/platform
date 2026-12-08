import { FileText } from '@tuturuuu/icons';
import { listMeetWorkspaceItems } from '@tuturuuu/internal-api/meet-call';
import type { WorkspaceItemAdapter } from '../adapters';
import type { WorkspaceItemPickerRow } from '../types';

/**
 * Docs shares workspace documents, which open in the documents editor.
 * The route lists them only while Docs sharing is on for the workspace.
 */
export const docsAdapter: WorkspaceItemAdapter = {
  app: 'docs',
  labelKey: 'docs',
  icon: FileText,
  list: async ({ meetingId, q, cursor, signal }) => {
    const page = await listMeetWorkspaceItems(
      meetingId,
      { app: 'docs', kind: 'doc', q, cursor },
      undefined,
      signal
    );
    return {
      wsId: page.wsId,
      choices: page.rows.map((row: WorkspaceItemPickerRow) => ({
        itemKind: 'doc' as const,
        row,
      })),
      nextCursor: page.nextCursor,
    };
  },
  toMetadata: ({ row }, wsId) => ({
    app: 'docs',
    itemKind: 'doc',
    wsId,
    itemId: row.itemId,
  }),
};
