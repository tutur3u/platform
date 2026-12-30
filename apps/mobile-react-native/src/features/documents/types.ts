export type DocumentOwnershipFilter = 'all' | 'mine' | 'shared' | 'meetings';
export type DocumentVisibilityFilter = 'all' | 'private' | 'public';
export type DocumentSort = 'edited' | 'title';
export type DocumentDateGroup = 'today' | 'yesterday' | 'week' | 'earlier';
export type DocumentSyncState =
  | 'synced'
  | 'queued'
  | 'syncing'
  | 'failed'
  | 'conflict';
export type DocumentSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface DocumentSummaryItem {
  id: string;
  /** Raw server document name (empty/null when untitled) used for title sorting. */
  rawName?: string | null;
  /** Precomputed display title (including untitled fallback) from domain logic. */
  displayTitle: string;
  /** Preformatted owner label from domain logic (e.g., "You", member name, "Unknown"). */
  ownerLabel: string;
  /** Preformatted last-edited timestamp label from domain logic. */
  editedAtLabel: string;
  /** Recency bucket provided by domain logic for Last Edited grouping. */
  dateGroup: DocumentDateGroup;
  isPublic: boolean;
  isUntitled?: boolean;
  isMeetingDocument?: boolean;
  syncState?: DocumentSyncState;
}

export interface DocumentDetailData {
  id: string;
  name: string;
  displayTitle: string;
  content: string;
  isPublic: boolean;
  ownerLabel: string;
  editedAtLabel: string;
  syncState?: DocumentSyncState;
}

export interface DocumentSavePayload {
  id: string;
  name: string;
  content: string;
}
