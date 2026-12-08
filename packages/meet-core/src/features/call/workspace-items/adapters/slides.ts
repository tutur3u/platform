import { Presentation } from '@tuturuuu/icons';
import { listMeetWorkspaceItems } from '@tuturuuu/internal-api/meet-call';
import type { WorkspaceItemAdapter } from '../adapters';
import type { WorkspaceItemPickerRow } from '../types';

/**
 * Slides shares office slide decks; the route lists them only while the
 * workspace has Slides on.
 */
export const slidesAdapter: WorkspaceItemAdapter = {
  app: 'slides',
  labelKey: 'slides',
  icon: Presentation,
  list: async ({ meetingId, q, cursor, signal }) => {
    const page = await listMeetWorkspaceItems(
      meetingId,
      { app: 'slides', kind: 'deck', q, cursor },
      undefined,
      signal
    );
    return {
      wsId: page.wsId,
      choices: page.rows.map((row: WorkspaceItemPickerRow) => ({
        itemKind: 'deck' as const,
        row,
      })),
      nextCursor: page.nextCursor,
    };
  },
  toMetadata: ({ row }, wsId) => ({
    app: 'slides',
    itemKind: 'deck',
    wsId,
    itemId: row.itemId,
  }),
};
