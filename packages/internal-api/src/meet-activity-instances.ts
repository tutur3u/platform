import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

export type MeetActivityKind =
  | 'board'
  | 'programming'
  | 'document'
  | 'polls'
  | 'quiz'
  | 'live-qa'
  | 'live-flashcards'
  | 'live-game'
  | 'live-icebreaker'
  | 'live-assessment'
  | 'upskii'
  | 'pen-whiteboard'
  | 'timers'
  | 'whiteboard'
  | 'breakouts'
  | 'workspace-item';

/** Apps whose items can be shared as a `workspace-item` activity. */
export type MeetWorkspaceItemApp =
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'tasks'
  | 'calendar';
export type MeetWorkspaceItemKind =
  | 'doc'
  | 'sheet'
  | 'deck'
  | 'task'
  | 'event'
  | 'agenda';

/**
 * Server-resolved, per-viewer card of a `workspace-item` instance. A generic
 * card carries nothing about the item. `title` may be empty (show a localized
 * label for the item kind then).
 */
export type MeetWorkspaceItemCard =
  | {
      access: 'full';
      app: MeetWorkspaceItemApp;
      itemKind: MeetWorkspaceItemKind;
      title: string;
      href: string;
    }
  | { access: 'generic' };

/**
 * Reference sent with `link` for a `workspace-item`: exactly these keys, plus
 * an optional `date` for a calendar event (accepted, never stored).
 */
export interface MeetWorkspaceItemRef {
  app: MeetWorkspaceItemApp;
  itemKind: MeetWorkspaceItemKind;
  /** Must be the meeting's workspace. For an agenda, `itemId` is `wsId`. */
  wsId: string;
  itemId: string;
}

export interface MeetActivityInstance {
  id: string;
  seriesKey: string;
  meetingId: string | null;
  activityKind: MeetActivityKind;
  title: string;
  externalResourceId: string | null;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
  /**
   * `workspace-item` only. Its title, metadata and externalResourceId are
   * redacted for every viewer; the card is all a viewer gets.
   */
  card?: MeetWorkspaceItemCard;
}

export interface MeetActivityInstanceList {
  canManage: boolean;
  seriesKey: string;
  activeInstanceId: string | null;
  instances: MeetActivityInstance[];
}

export type MeetActivityInstanceCommand =
  | {
      action: 'ensure';
      activityKind: MeetActivityKind;
      title: string;
      externalResourceId?: string | null;
      metadata?: Record<string, unknown>;
    }
  | {
      action: 'create';
      activityKind: MeetActivityKind;
      title: string;
      externalResourceId?: string | null;
      metadata?: Record<string, unknown>;
    }
  | {
      action: 'link';
      activityKind: MeetActivityKind;
      title: string;
      externalResourceId: string;
      metadata?: Record<string, unknown>;
    }
  | {
      action: 'switch';
      instanceId: string;
    }
  | {
      action: 'update';
      instanceId: string;
      /** Narrows the server's instance lookup to one kind. */
      activityKind?: MeetActivityKind;
      title?: string;
      /** Replaces the instance's metadata. */
      metadata?: Record<string, unknown>;
      /** Keys merged into the stored metadata; null removes a key. */
      metadataPatch?: Record<string, unknown>;
      /** Refuse the save unless this instance is still the active one. */
      expectedActiveInstanceId?: string;
    };

function activityInstancesPath(meetingId: string) {
  return `/api/meet-call/${encodePathSegment(meetingId)}/activity-instances`;
}

export function listMeetActivityInstances(
  meetingId: string,
  activityKind?: MeetActivityKind,
  options?: InternalApiClientOptions
) {
  const suffix = activityKind
    ? `?kind=${encodeURIComponent(activityKind)}`
    : '';
  return getInternalApiClient(options).json<MeetActivityInstanceList>(
    `${activityInstancesPath(meetingId)}${suffix}`,
    { cache: 'no-store' }
  );
}

export function updateMeetActivityInstances(
  meetingId: string,
  command: MeetActivityInstanceCommand,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    instance: MeetActivityInstance;
  }>(activityInstancesPath(meetingId), {
    method: 'POST',
    body: JSON.stringify(command),
    headers: { 'Content-Type': 'application/json' },
  });
}
