import type {
  MeetActivityInstance,
  MeetActivityKind,
} from '@tuturuuu/internal-api/meet-call';

/**
 * Shapes of the Workspace activity: a workspace item a host shares into the
 * room. The server owns the stored reference, the access checks and the card
 * each viewer receives; the client renders only what the server resolved.
 */

export type WorkspaceItemApp =
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'tasks'
  | 'calendar';

export type WorkspaceItemKind =
  | 'doc'
  | 'sheet'
  | 'deck'
  | 'board'
  | 'task'
  | 'event'
  | 'agenda';

/** The activity kind the instances route stores shared items under. */
export const WORKSPACE_ITEM_ACTIVITY_KIND =
  'workspace-item' as unknown as MeetActivityKind;

/** The stored reference; never a URL. `date` is set for calendar events. */
export interface WorkspaceItemMetadata {
  app: WorkspaceItemApp;
  itemKind: WorkspaceItemKind;
  wsId: string;
  itemId: string;
  date?: string;
}

/**
 * What one viewer sees of a shared item. `full` only when the server checked
 * this viewer may open the item; everyone else gets `generic`, which carries
 * no title, workspace, item id or link.
 */
export type WorkspaceItemCard =
  | {
      access: 'full';
      app: WorkspaceItemApp;
      itemKind: WorkspaceItemKind;
      title: string;
      href: string;
    }
  | { access: 'generic' };

/** An instance row of the Workspace activity, as the list route returns it. */
export type WorkspaceItemInstance = MeetActivityInstance & {
  card?: WorkspaceItemCard;
};

/** One row of the picker's list, and the page the picker route returns. */
export type {
  MeetWorkspaceItemPage as WorkspaceItemPickerPage,
  MeetWorkspaceItemRow as WorkspaceItemPickerRow,
} from '@tuturuuu/internal-api/meet-call';

/** Refusal codes of the picker and link routes. */
export type WorkspaceItemErrorCode =
  | 'workspace_item_unavailable'
  | 'workspace_item_forbidden';
