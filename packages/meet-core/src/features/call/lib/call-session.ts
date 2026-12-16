import { resolveMeetRealtimeUrl } from '@tuturuuu/realtime/meet';
import 'server-only';

import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  getMeetRealtimeScopesForRole,
  meetAccountDeviceId,
  type MeetRealtimeAdmission,
  type MeetRealtimeRole,
  meetRealtimeTokenPayloadSchema,
  meetStreamEntitlement,
  MEET_STAFF_ROOM_DURATION_SECONDS,
  type MeetStreamTier,
} from '@tuturuuu/realtime/meet';
import { MEET_CLASSROOM_TOOLS_SCOPE } from '@tuturuuu/realtime/meet/classroom-tools-schema';
import { MEET_PROACTIVE_SETTING_KEYS } from '@tuturuuu/realtime/meet/meet-proactive-settings';
import type { MeetRoomDefaultsToken } from '@tuturuuu/realtime/meet/room-defaults-schema';
import { eventRoomTokenPolicy } from '@tuturuuu/utils/meet-event-room-contract';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { signMeetRealtimeToken } from '@tuturuuu/realtime/meet/token';

export { getMeetRealtimeTokenSecret } from './realtime-token-secret';
import { getMeetRealtimeTokenSecret } from './realtime-token-secret';

const TOKEN_TTL_MS = 10 * 60_000;
const NOTES_SHARING_TTL_MS = 30_000;

/**
 * Dedicated scenario rooms never inherit guest access, public previews,
 * shared notes, or proactive Mira presets from a host's workspace defaults.
 */
function sanitizeScenarioRoomDefaults(
  defaults: MeetRoomDefaultsToken | undefined
): MeetRoomDefaultsToken | undefined {
  if (!defaults) return undefined;
  const settings = { ...defaults.settings };
  delete settings.allowAnonymousGuests;
  delete settings.publicLinkPreview;
  delete settings.shareNotes;
  delete settings.shareNotesAfterMeeting;
  for (const key of MEET_PROACTIVE_SETTING_KEYS) {
    delete settings[key];
  }
  const { notesSharingUntil: _notesSharingUntil, ...rest } = defaults;
  return { ...rest, settings };
}

/**
 * If the lookup fails, joining proceeds with the presets the room holds. A
 * caller that shows or changes settings sets `required` and fails instead.
 */
async function workspaceRoomDefaults(
  wsId: string,
  parley = false,
  required = false
) {
  try {
    const { readWorkspaceMeetSettings } =
      await import('../../workspace-settings/server');
    const { roomDefaultsToken } =
      await import('../../workspace-settings/settings');
    const defaults = roomDefaultsToken(await readWorkspaceMeetSettings(wsId));
    if (parley) return sanitizeScenarioRoomDefaults(defaults);
    if (
      defaults?.settings.shareNotes !== true &&
      defaults?.settings.shareNotesAfterMeeting !== true
    )
      return defaults;

    const { readMeetTranscriptionAvailability } =
      await import('../../meeting-ai/server/transcription-availability');
    if (!(await readMeetTranscriptionAvailability(wsId)).available)
      return defaults;

    return {
      ...defaults,
      notesSharingUntil: Math.floor((Date.now() + NOTES_SHARING_TTL_MS) / 1000),
    };
  } catch (error) {
    if (required) throw error;
    console.warn('Meet workspace defaults unavailable', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return undefined;
  }
}

export function getMeetRealtimeUrl() {
  return resolveMeetRealtimeUrl(
    process.env.NEXT_PUBLIC_MEET_REALTIME_URL || process.env.MEET_REALTIME_URL,
    process.env.NODE_ENV === 'development'
  );
}

/**
 * Mints the short-lived join token the browser hands to the realtime server.
 *
 * The Cloudflare app secret never leaves the server: the browser only ever gets
 * this HMAC token, and the realtime server performs SFU calls on its behalf.
 */
export async function getMeetCallSession({
  displayName,
  deviceId,
  service = false,
  readRoomState = false,
  requireRoomDefaults = false,
  authorizeNotesSharing = false,
  classroomTools = false,
  maxRoomDurationSeconds = 7200,
  workspaceMember = false,
  fullMember = false,
  avatarUrl,
  admission = 'open',
  guest = false,
  guestTurnstileVerified,
  guestEventProof,
  qaTest,
  qaTag,
  excludeAnalytics,
  excludeBilling,
  eventHost,
  miraAttendeeStaff,
  sameRoomAudioStaff,
  trustedJoin,
  eventRoom,
  scenarioRoom = false,
  coHost = false,
  participantKind,
  isHost,
  meetingId,
  streamTier = 'free',
  userId,
  wsId,
}: {
  displayName: string;
  deviceId?: string;
  service?: boolean;
  /** Internal GET /room-state only. Admission and settings writes resolve capacity. */
  readRoomState?: boolean;
  /** Fail when the workspace defaults cannot be read, instead of omitting them. */
  requireRoomDefaults?: boolean;
  /** Internal room-state PATCH with current workspace acceptance. */
  authorizeNotesSharing?: boolean;
  classroomTools?: boolean;
  maxRoomDurationSeconds?: number;
  workspaceMember?: boolean;
  /** A full workspace MEMBER (not GUEST); signs the participant's member claim. */
  fullMember?: boolean;
  avatarUrl?: string;
  admission?: MeetRealtimeAdmission;
  /** Anonymous guests always wait in the lobby and never host. */
  guest?: boolean;
  guestTurnstileVerified?: true;
  guestEventProof?: number;
  qaTest?: true;
  qaTag?: string;
  excludeAnalytics?: true;
  excludeBilling?: true;
  eventHost?: true;
  miraAttendeeStaff?: true;
  /** Issued only after live verified Tuturuuu staff Auth check. */
  sameRoomAudioStaff?: true;
  /** Mutual verified @tuturuuu.com trust; skips the lobby, not member identity. */
  trustedJoin?: true;
  eventRoom?: EventRoomRow | null;
  /** Server-resolved dedicated scenario room flag; enforces Parley room rules. */
  scenarioRoom?: boolean;
  /** Workspace admins who are not the meeting creator. */
  coHost?: boolean;
  participantKind?: 'member' | 'guest';
  isHost: boolean;
  meetingId: string;
  /** From the participant's own plan; guests and unknown plans get free. */
  streamTier?: MeetStreamTier;
  userId: string;
  wsId: string;
}) {
  const parley = MEETING_APP === 'parley' || scenarioRoom === true;
  // Writable tokens carry defaults so the room can apply them on a join or
  // service call. Room-state reads only need the current policy.
  const [roomDefaults, capacity] = await Promise.all([
    readRoomState
      ? undefined
      : workspaceRoomDefaults(wsId, parley, requireRoomDefaults),
    eventRoom
      ? {
          maxParticipants: eventRoom.capacity,
          maxViewers: eventRoom.capacity,
          maxPublishers: eventRoom.capacity,
        }
      : service || readRoomState
        ? {}
        : import('./classroom-policy').then((policy) =>
            policy.getMeetRoomCapacityLimits(meetingId, wsId, parley)
          ),
  ]);
  // A member's connection id never equals the account id, which the call
  // socket would show to guests. Without a device id it is the account's keyed
  // room id, so reconnects and service calls keep one identity. A guest id is
  // already a per-meeting pseudonym, not a platform account.
  const deviceUserId = deviceId
    ? await meetDeviceIdentity(userId, deviceId)
    : guest
      ? userId
      : await meetAccountDeviceId(
          getMeetRealtimeTokenSecret(),
          `${wsId}:${meetingId}`,
          userId
        );
  const host = eventRoom ? eventRoom.host_ids.includes(userId) : isHost;
  const managesAsCoHost = eventRoom
    ? eventRoom.co_host_ids.includes(userId)
    : coHost;
  const role: MeetRealtimeRole = host && !guest ? 'host' : 'speaker';
  const payload = meetRealtimeTokenPayloadSchema.parse({
    admission: role === 'host' ? 'open' : guest ? 'lobby' : admission,
    ...(guest ? { guest: true, guestTurnstileVerified, guestEventProof } : {}),
    ...(qaTest ? { qaTest } : {}),
    ...(qaTag ? { qaTag } : {}),
    ...(excludeAnalytics ? { excludeAnalytics } : {}),
    ...(excludeBilling ? { excludeBilling } : {}),
    ...(sameRoomAudioStaff ? { sameRoomAudioStaff } : {}),
    ...(trustedJoin && !guest && !service && !eventRoom && admission === 'lobby'
      ? { trustedJoin }
      : {}),
    ...(service && miraAttendeeStaff ? { miraAttendeeStaff } : {}),
    ...(role === 'host' && eventHost && !eventRoom && !parley
      ? { eventHost }
      : {}),
    ...(eventRoom ? { eventRoom: eventRoomTokenPolicy(eventRoom) } : {}),
    ...(fullMember && !service && !guest && !eventRoom
      ? { workspaceMember: true as const }
      : {}),
    ...(participantKind ? { participantKind } : {}),
    avatarUrl,
    displayName,
    exp: Math.floor(
      (Date.now() +
        (authorizeNotesSharing ? NOTES_SHARING_TTL_MS : TOKEN_TTL_MS)) /
        1000
    ),
    limits: {
      maxRoomDurationSeconds: eventRoom ? undefined : maxRoomDurationSeconds,
      ...capacity,
      stream: meetStreamEntitlement(
        !eventRoom &&
          maxRoomDurationSeconds === MEET_STAFF_ROOM_DURATION_SECONDS
          ? 'paid'
          : guest
            ? 'free'
            : streamTier
      ),
      video: {
        defaultCameraEnabled: false,
        maxFrameRate: 24,
        maxHeight: 720,
        maxWidth: 1280,
      },
    },
    meetingId,
    meetingApp: parley ? 'parley' : 'meet',
    mode: 'call',
    role,
    roomId: `${wsId}:${meetingId}`,
    ...(roomDefaults ? { roomDefaults } : {}),
    scopes: [
      ...getMeetRealtimeScopesForRole(role),
      ...(role === 'host' && authorizeNotesSharing
        ? ['meet:notes-sharing']
        : []),
      ...(managesAsCoHost && !guest && role !== 'host' ? ['class:cohost'] : []),
      ...(service && classroomTools ? [MEET_CLASSROOM_TOOLS_SCOPE] : []),
      ...(service
        ? ['meet:server', ...(workspaceMember ? ['meet:workspace-member'] : [])]
        : []),
    ],
    userId: deviceUserId,
    accountId: userId,
    wsId,
  });

  return {
    displayName,
    realtimeUrl: getMeetRealtimeUrl(),
    role,
    token: signMeetRealtimeToken(payload, getMeetRealtimeTokenSecret()),
  };
}

/** Account-bound identity prevents a client-chosen device ID impersonating another participant. */
export async function meetDeviceIdentity(accountId: string, deviceId: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${accountId}:${deviceId}`)
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
