import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import { parseInternalApiError } from './internal-api-error';
import type { MeetActivityInstance } from './meet-activity-instances';
import type {
  OfficeAccess,
  OfficeContent,
  OfficeRole,
  OfficeVisibility,
} from './office';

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

export interface MeetWorkspaceItemCreateCommand {
  app: 'docs' | 'sheets' | 'slides';
  title: string;
  visibility?: 'workspace' | 'restricted';
}

export type MeetEmbeddedWorkspaceItemContent =
  | {
      app: 'docs';
      itemKind: 'doc';
      instanceId: string;
      wsId: string;
      itemId: string;
      title: string;
      href: string;
      personal: boolean;
      access: OfficeAccess;
      realtime: boolean;
      document: {
        id: string;
        name: string;
        content: string | null;
        isPublic: boolean;
        updatedAt: string | null;
      };
    }
  | {
      app: 'sheets' | 'slides';
      itemKind: 'sheet' | 'deck';
      instanceId: string;
      wsId: string;
      itemId: string;
      title: string;
      href: string;
      personal: boolean;
      access: OfficeAccess;
      item: {
        id: string;
        kind: 'sheet' | 'slides';
        title: string;
        content: OfficeContent;
        contentSchema: 'sheet' | 'slides' | null;
        contentSchemaVersion: number;
        revision: number;
        visibility: OfficeVisibility;
        updatedAt: string;
      };
    };

export type MeetWorkspaceItemSaveCommand =
  | {
      app: 'docs';
      instanceId: string;
      name?: string;
      content?: string;
      baseUpdatedAt?: string;
    }
  | {
      app: 'sheets' | 'slides';
      instanceId: string;
      title?: string;
      content: OfficeContent;
      contentSchemaVersion: number;
      baseRevision: number;
    };

export type MeetWorkspaceItemSaveResult =
  | { status: 'saved'; updatedAt?: string | null; revision?: number }
  | {
      status: 'conflict';
      code:
        | 'DOCUMENT_VERSION_CONFLICT'
        | 'DOCS_ROOM_ACTIVE'
        | 'OFFICE_REVISION_CONFLICT';
      updatedAt?: string | null;
      currentRevision?: number;
    };

export interface MeetWorkspaceItemShareMember {
  userId: string;
  displayName: string;
  role: OfficeRole;
}

export interface MeetWorkspaceShareCandidate {
  userId: string;
  displayName: string;
}

export interface MeetWorkspaceItemSharingState {
  app: 'docs' | 'sheets' | 'slides';
  personal: boolean;
  canManage: boolean;
  visibility: OfficeVisibility | 'workspace_permission';
  members: MeetWorkspaceItemShareMember[];
  workspaceMembers: MeetWorkspaceShareCandidate[];
}

export type MeetWorkspaceItemShareCommand =
  | {
      action: 'visibility';
      instanceId: string;
      visibility: 'restricted' | 'workspace';
    }
  | {
      action: 'grant';
      instanceId: string;
      userId: string;
      role: 'viewer' | 'editor';
    }
  | {
      action: 'revoke';
      instanceId: string;
      userId: string;
    };

function workspaceItemsPath(meetingId: string) {
  return `/api/meet-call/${encodePathSegment(meetingId)}/workspace-items`;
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
    workspaceItemsPath(meetingId),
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

/** Creates a new Doc, Sheet or Slide deck in the meeting's workspace and shares it. */
export function createMeetWorkspaceItem(
  meetingId: string,
  command: MeetWorkspaceItemCreateCommand,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ instance: MeetActivityInstance }>(
    workspaceItemsPath(meetingId),
    {
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify(command),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

/** Loads the embedded Doc, Sheet or Slide deck for an authorized viewer. */
export function getMeetWorkspaceItemContent(
  meetingId: string,
  instanceId?: string,
  options?: InternalApiClientOptions,
  signal?: AbortSignal
) {
  return getInternalApiClient(options).json<MeetEmbeddedWorkspaceItemContent>(
    `${workspaceItemsPath(meetingId)}/content`,
    {
      cache: 'no-store',
      signal,
      query: instanceId ? { instanceId } : undefined,
    }
  );
}

/** Saves edits to an embedded Doc, Sheet or Slide deck with conflict reporting. */
export async function saveMeetWorkspaceItemContent(
  meetingId: string,
  command: MeetWorkspaceItemSaveCommand,
  options?: InternalApiClientOptions,
  signal?: AbortSignal
): Promise<MeetWorkspaceItemSaveResult> {
  const response = await getInternalApiClient(options).fetch(
    `${workspaceItemsPath(meetingId)}/content`,
    {
      method: 'PUT',
      cache: 'no-store',
      signal,
      body: JSON.stringify(command),
      headers: { 'Content-Type': 'application/json' },
    }
  );
  if (response.ok) return response.json();
  if (response.status === 409) {
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (
      body &&
      typeof body === 'object' &&
      'status' in body &&
      (body as { status?: unknown }).status === 'conflict'
    ) {
      return body as MeetWorkspaceItemSaveResult;
    }
  }
  throw await parseInternalApiError(response);
}

/** Reads explicit sharing settings for a meeting's active workspace item. */
export function getMeetWorkspaceItemSharing(
  meetingId: string,
  instanceId?: string,
  options?: InternalApiClientOptions,
  signal?: AbortSignal
) {
  return getInternalApiClient(options).json<MeetWorkspaceItemSharingState>(
    `${workspaceItemsPath(meetingId)}/share`,
    {
      cache: 'no-store',
      signal,
      query: instanceId ? { instanceId } : undefined,
    }
  );
}

/** Applies an explicit visibility or member-role change on a Sheet or Slide deck. */
export function updateMeetWorkspaceItemSharing(
  meetingId: string,
  command: MeetWorkspaceItemShareCommand,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetWorkspaceItemSharingState>(
    `${workspaceItemsPath(meetingId)}/share`,
    {
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify(command),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}
