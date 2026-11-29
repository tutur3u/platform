import { z } from 'zod';
import { getInternalApiClient, type InternalApiClientOptions } from '../client';

// Client contract for Meet event rooms: persistent, platform-admin-managed
// meeting links with no duration cap. Admin paths are app-relative; the
// registered Admin app-base resolver adds the mount. The public join resolver
// is served by the Meet app.

export const MEET_EVENT_ROOM_SLUG_MIN = 3;
export const MEET_EVENT_ROOM_SLUG_MAX = 64;
export const MEET_EVENT_ROOM_TITLE_MAX = 200;
export const MEET_EVENT_ROOM_CAPACITY_MAX = 10_000;
export const MEET_EVENT_ROOM_ALLOWLIST_MAX = 2_000;
export const MEET_EVENT_ROOM_HOSTS_MAX = 50;

export const MEET_EVENT_ROOM_ACCESS_MODES = [
  'link',
  'signed_in',
  'allowlist',
] as const;

export const MEET_EVENT_ROOM_ACTIVITIES = [
  'polls',
  'qa',
  'reactions',
  'whiteboard',
  'breakouts',
] as const;

/** Lowercase letters, digits and single inner hyphens. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const meetEventRoomSlugSchema = z
  .string()
  .trim()
  .min(MEET_EVENT_ROOM_SLUG_MIN)
  .max(MEET_EVENT_ROOM_SLUG_MAX)
  .regex(SLUG_PATTERN);

/** An email address or an `@domain` entry. */
const ALLOWLIST_ENTRY_PATTERN =
  /^(?:[^\s@]+@|@)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export const meetEventRoomAllowlistEntrySchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(ALLOWLIST_ENTRY_PATTERN);

export const meetEventRoomInputSchema = z
  .object({
    slug: meetEventRoomSlugSchema,
    title: z.string().trim().min(1).max(MEET_EVENT_ROOM_TITLE_MAX),
    hosts: z.array(z.guid()).max(MEET_EVENT_ROOM_HOSTS_MAX),
    accessMode: z.enum(MEET_EVENT_ROOM_ACCESS_MODES),
    allowlist: z
      .array(meetEventRoomAllowlistEntrySchema)
      .max(MEET_EVENT_ROOM_ALLOWLIST_MAX),
    waitingRoom: z.boolean(),
    recording: z.boolean(),
    transcription: z.boolean(),
    mira: z.boolean(),
    defaultActivities: z.array(z.enum(MEET_EVENT_ROOM_ACTIVITIES)),
    pinnedQr: z.boolean(),
    capacity: z
      .number()
      .int()
      .min(1)
      .max(MEET_EVENT_ROOM_CAPACITY_MAX)
      .nullable(),
  })
  .strict()
  .refine(
    (room) => room.accessMode !== 'allowlist' || room.allowlist.length > 0,
    {
      path: ['allowlist'],
      message: 'allowlist_required',
    }
  );

export type MeetEventRoomAccessMode =
  (typeof MEET_EVENT_ROOM_ACCESS_MODES)[number];
export type MeetEventRoomActivity = (typeof MEET_EVENT_ROOM_ACTIVITIES)[number];
export type MeetEventRoomInput = z.infer<typeof meetEventRoomInputSchema>;

export interface MeetEventRoomHost {
  userId: string;
  displayName: string | null;
  email: string | null;
}

export interface MeetEventRoom extends Omit<MeetEventRoomInput, 'hosts'> {
  id: string;
  hosts: MeetEventRoomHost[];
  /** Kill switch: false stops new joins immediately. */
  joinsEnabled: boolean;
  archivedAt: string | null;
  shortUrl: string | null;
  joinUrl: string;
  createdAt: string;
  updatedAt: string;
}

export type MeetEventRoomStatusFilter = 'active' | 'archived' | 'all';

export interface MeetEventRoomHostCandidate {
  id: string;
  displayName: string | null;
  email: string | null;
  handle: string | null;
}

/** Join resolution outcomes for `/meet/e/<slug>`. */
export type MeetEventRoomJoinResolution =
  | { status: 'ready'; title: string; roomCode: string }
  | { status: 'archived'; title: string }
  | { status: 'paused'; title: string }
  | { status: 'sign_in_required'; title: string }
  | { status: 'not_allowlisted'; title: string; email: string | null }
  | { status: 'not_found' };

/** The scannable link: the short link when one exists, else the join URL. */
export function meetEventRoomShareUrl(
  room: Pick<MeetEventRoom, 'joinUrl' | 'shortUrl'>
) {
  return room.shortUrl?.trim() || room.joinUrl;
}

const BASE = '/api/v1/infrastructure/meet/event-rooms';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function roomPath(id: string, suffix = '') {
  return `${BASE}/${encodeURIComponent(id)}${suffix}`;
}

export function listMeetEventRooms(
  params: { q?: string; status?: MeetEventRoomStatusFilter } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ rooms: MeetEventRoom[] }>(BASE, {
    cache: 'no-store',
    query: { q: params.q?.trim() || undefined, status: params.status },
  });
}

export function getMeetEventRoom(
  id: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(
    roomPath(id),
    { cache: 'no-store' }
  );
}

export function createMeetEventRoom(
  payload: MeetEventRoomInput,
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
  id: string,
  payload: Partial<MeetEventRoomInput> & {
    archived?: boolean;
    joinsEnabled?: boolean;
  },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ room: MeetEventRoom }>(
    roomPath(id),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: JSON_HEADERS,
      method: 'PATCH',
    }
  );
}

export function deleteMeetEventRoom(
  id: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ ok: true }>(roomPath(id), {
    cache: 'no-store',
    method: 'DELETE',
  });
}

export function searchMeetEventRoomHostCandidates(
  q: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    users: MeetEventRoomHostCandidate[];
  }>(`${BASE}/host-candidates`, {
    cache: 'no-store',
    query: { q: q.trim(), limit: 8 },
  });
}

/**
 * Resolves `/meet/e/<slug>` for the current viewer. Server callers pass
 * `withForwardedInternalApiAuth(headers)` so the viewer's session decides
 * signed-in and allowlist access.
 */
export function resolveMeetEventRoomJoin(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MeetEventRoomJoinResolution>(
    `/api/v1/meet/event-rooms/${encodeURIComponent(slug)}/resolve`,
    { cache: 'no-store' }
  );
}
