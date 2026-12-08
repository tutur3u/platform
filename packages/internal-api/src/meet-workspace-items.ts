import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/** One item the host may share from an app of the meeting's workspace. */
export interface MeetWorkspaceItemRow {
  itemId: string;
  title: string;
  subtitle?: string;
  /** Calendar events: the event's start, used by its deep link. */
  date?: string;
}

/** A page of shareable items; `wsId` is the meeting's workspace. */
export interface MeetWorkspaceItemPage {
  wsId: string;
  rows: MeetWorkspaceItemRow[];
  nextCursor?: string | null;
}

export interface MeetWorkspaceItemQuery {
  app: string;
  kind?: string;
  q?: string;
  cursor?: string | null;
}

/**
 * Lists items of one app the signed-in host may share into the meeting. The
 * Meet route checks the host's access in the owning app and refuses with a
 * `{ code }` body (`workspace_item_unavailable`, `workspace_item_forbidden`).
 */
export function listMeetWorkspaceItems(
  meetingId: string,
  { app, kind, q, cursor }: MeetWorkspaceItemQuery,
  options?: InternalApiClientOptions,
  signal?: AbortSignal
) {
  return getInternalApiClient(options).json<MeetWorkspaceItemPage>(
    `/api/meet-call/${encodePathSegment(meetingId)}/workspace-items`,
    {
      cache: 'no-store',
      signal,
      query: {
        app,
        ...(kind ? { kind } : {}),
        ...(q?.trim() ? { q: q.trim() } : {}),
        ...(cursor ? { cursor } : {}),
      },
    }
  );
}
