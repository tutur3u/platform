import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

export type MeetWhiteboardRole = 'edit' | 'view';
export type MeetWhiteboardGuestAccess = 'none' | 'view' | 'draw';
export interface MeetWhiteboardLink {
  boardId: string;
  title: string;
  role: MeetWhiteboardRole;
  /** Present only for people who can manage links. */
  guestAccess?: MeetWhiteboardGuestAccess;
  /** The key room presence names this board by, for following the room. */
  presenceKey?: string;
}
export interface MeetWhiteboardList {
  canManage: boolean;
  links: MeetWhiteboardLink[];
  /** Active/default board id for this meeting or recurring series, if linked. */
  activeBoardId?: string | null;
  /** Workspace boards a manager can link; empty for everyone else. */
  available: { id: string; title: string }[];
  /**
   * Present only for managers: whether guests with `draw` access may draw
   * yet. While false they open every board view-only.
   */
  guestDraw?: boolean;
}
export interface MeetWhiteboardJoin {
  endpoint: string;
  token: string;
  role: MeetWhiteboardRole;
  refreshSeconds: number;
  board: { id: string; title: string };
  user: { id: string; displayName: string };
  /** Signed proof for room presence that this person joined the board. */
  presenceClaim?: string;
}
export type MeetWhiteboardCommand =
  | { action: 'join'; boardId: string }
  | {
      action: 'ensure';
      title?: string;
      guestAccess?: MeetWhiteboardGuestAccess;
    }
  | {
      action: 'link';
      boardId: string;
      guestAccess?: MeetWhiteboardGuestAccess;
    }
  | {
      action: 'create';
      title: string;
      guestAccess?: MeetWhiteboardGuestAccess;
    }
  | { action: 'unlink'; boardId: string }
  | {
      action: 'guest-access';
      boardId: string;
      guestAccess: MeetWhiteboardGuestAccess;
    };

function whiteboardPath(meetingId: string) {
  return `/api/meet-call/${encodePathSegment(meetingId)}/whiteboard`;
}
export function listMeetWhiteboards(
  meetingId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetWhiteboardList>(
    whiteboardPath(meetingId),
    { cache: 'no-store' }
  );
}
/** The boards an ended meeting linked, for its recap. */
export interface MeetRecapWhiteboardList {
  links: { boardId: string; title: string }[];
}
/**
 * Lists an ended meeting's boards for its recap. Unlike the live list it
 * needs no room connection; the server checks the viewer's current access.
 */
export function listMeetRecapWhiteboards(
  meetingId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetRecapWhiteboardList>(
    `${whiteboardPath(meetingId)}?view=recap`,
    { cache: 'no-store' }
  );
}
export function joinMeetWhiteboard(
  meetingId: string,
  boardId: string,
  options?: InternalApiClientOptions
) {
  return postMeetWhiteboard<MeetWhiteboardJoin>(
    meetingId,
    { action: 'join', boardId },
    options
  );
}
export function updateMeetWhiteboards(
  meetingId: string,
  command: Exclude<MeetWhiteboardCommand, { action: 'join' }>,
  options?: InternalApiClientOptions
) {
  return postMeetWhiteboard<{
    boardId: string;
    guestAccess?: MeetWhiteboardGuestAccess;
    reused?: boolean;
  }>(meetingId, command, options);
}
function postMeetWhiteboard<T>(
  meetingId: string,
  command: MeetWhiteboardCommand,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<T>(whiteboardPath(meetingId), {
    method: 'POST',
    body: JSON.stringify(command),
    headers: { 'Content-Type': 'application/json' },
  });
}
