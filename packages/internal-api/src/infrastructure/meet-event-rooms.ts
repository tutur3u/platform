import { getInternalApiClient, type InternalApiClientOptions } from '../client';
import { InternalApiError } from '../internal-api-error';

// HTTP client for Meet event rooms. Request validation lives in
// `@tuturuuu/utils/meet-event-room-contract`, which this published package
// cannot import; these types mirror the JSON that Web returns. Admin routes are
// served by Web under `/api/v1/admin/meet/event-rooms` and keyed by slug. The
// public join lookup is `/api/v1/meet/event-rooms/{slug}/join`.

export type MeetEventRoomAccessMode = 'link' | 'signed_in' | 'allowlist';
export type MeetEventRoomActivity = 'polls' | 'forms' | 'timer' | 'whiteboard';

/** Fields a PATCH may change. */
export interface MeetEventRoomSettings {
  title: string;
  hostIds: string[];
  coHostIds: string[];
  accessMode: MeetEventRoomAccessMode;
  allowlistUserIds: string[];
  waitingRoom: boolean;
  recording: boolean;
  transcription: boolean;
  mira: boolean;
  pinnedQr: boolean;
  defaultActivities: MeetEventRoomActivity[];
  capacity: number;
  /** False stops new joins without archiving the room. */
  enabled: boolean;
}

export interface MeetEventRoom extends MeetEventRoomSettings {
  id: string;
  wsId: string;
  slug: string;
  meetingId: string;
  shortSlug: string;
  shortUrl: string;
  joinUrl: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

export type MeetEventRoomCreateInput = Partial<MeetEventRoomSettings> &
  Pick<MeetEventRoomSettings, 'title' | 'hostIds'> & {
    slug: string;
    wsId: string;
    shortSlug?: string;
    shortLinkMode?: 'ensure' | 'adopt';
  };

export type MeetEventRoomUpdate = Partial<MeetEventRoomSettings>;

export const MEET_EVENT_ROOM_ADMIN_ERRORS = [
  'invalid_input',
  'unauthorized',
  'forbidden',
  'csrf_rejected',
  'mfa_required',
  'not_found',
  'alias_not_found',
  'slug_taken',
  'alias_conflict',
  'room_archived',
  'payload_too_large',
  'rate_limited',
  'feature_disabled',
  'unavailable',
] as const;
export type MeetEventRoomAdminError =
  (typeof MEET_EVENT_ROOM_ADMIN_ERRORS)[number];

/** A joinable room. `callPath` is relative to the Meet app root. */
export interface MeetEventRoomJoin {
  slug: string;
  title: string;
  accessMode: MeetEventRoomAccessMode;
  meetingId: string;
  callPath: string;
}

/** Join refusals in the order the endpoint checks them. */
export const MEET_EVENT_ROOM_JOIN_REFUSALS = [
  'feature_disabled',
  'not_found',
  'room_archived',
  'room_disabled',
  'sign_in_required',
  'access_denied',
] as const;
export type MeetEventRoomJoinRefusal =
  (typeof MEET_EVENT_ROOM_JOIN_REFUSALS)[number];

/** Machine code from an event room error body (`{ error: code }`). */
export function meetEventRoomErrorCode(error: unknown) {
  if (!(error instanceof InternalApiError)) return null;
  return error.code ?? error.message;
}

/** The scannable link: the short link when present, else the join URL. */
export function meetEventRoomShareUrl(room: {
  joinUrl: string;
  shortUrl?: string | null;
}) {
  return room.shortUrl?.trim() || room.joinUrl;
}

const BASE = '/api/v1/admin/meet/event-rooms';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function roomPath(slug: string, suffix = '') {
  return `${BASE}/${encodeURIComponent(slug)}${suffix}`;
}

export function listMeetEventRooms(
  params: { after?: string | null } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    rooms: MeetEventRoom[];
    nextCursor: string | null;
  }>(BASE, {
    cache: 'no-store',
    query: { after: params.after ?? undefined },
  });
}

export function getMeetEventRoom(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(
    roomPath(slug),
    { cache: 'no-store' }
  );
}

export function createMeetEventRoom(
  payload: MeetEventRoomCreateInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(BASE, {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: JSON_HEADERS,
    method: 'POST',
  });
}

export function updateMeetEventRoom(
  slug: string,
  payload: MeetEventRoomUpdate,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(
    roomPath(slug),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: JSON_HEADERS,
      method: 'PATCH',
    }
  );
}

/** An account the people lookup returned. Either name or email may be null. */
export interface MeetEventRoomPerson {
  id: string;
  displayName: string | null;
  email: string | null;
}

/** Shortest trimmed query the people lookup accepts. */
export const MEET_EVENT_ROOM_PEOPLE_QUERY_MIN = 3;
/** Longest trimmed query the people lookup accepts. */
export const MEET_EVENT_ROOM_PEOPLE_QUERY_MAX = 160;

/**
 * Searches active accounts by display name or email for the host, co-host and
 * allowlist fields. Returns at most 20 matches. Without `query` the same path
 * reads the room whose slug is `people`, so callers must send a non-empty
 * query.
 */
export function searchMeetEventRoomPeople(
  query: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ people: MeetEventRoomPerson[] }>(
    `${BASE}/people`,
    { cache: 'no-store', query: { query } }
  );
}

/** Archiving is permanent; the slug stays reserved. */
export function archiveMeetEventRoom(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(
    roomPath(slug, '/archive'),
    { cache: 'no-store', method: 'POST' }
  );
}

export function deleteMeetEventRoom(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<void>(roomPath(slug), {
    cache: 'no-store',
    method: 'DELETE',
  });
}

/**
 * Looks up `/meet/e/{slug}` for the current viewer. Server callers pass
 * `withForwardedInternalApiAuth(headers)` so the viewer's session decides
 * signed-in and allowlist access.
 */
export function getMeetEventRoomJoin(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetEventRoomJoin>(
    `/api/v1/meet/event-rooms/${encodeURIComponent(slug)}/join`,
    { cache: 'no-store' }
  );
}
