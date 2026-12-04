import {
  getMeetRealtimeScopesForRole,
  meetAccountDeviceId,
  type MeetRealtimeAdmission,
  type MeetRealtimeRole,
  type MeetRealtimeRoomMode,
  meetRealtimeTokenPayloadSchema,
  meetStreamEntitlement,
  MEET_STAFF_ROOM_DURATION_SECONDS,
  resolveMeetRealtimeUrl,
} from '@tuturuuu/realtime/meet';
import { signMeetRealtimeToken } from '@tuturuuu/realtime/meet/token';
import { MEET_REALTIME_SERVICE_USER_AGENT } from '@tuturuuu/meet-core/realtime-service-headers';

const TOKEN_TTL_MS = 10 * 60_000;

function getMeetRealtimeTokenSecret() {
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET;

  if (secret?.trim()) {
    return secret.trim();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Meet realtime token signing requires MEET_REALTIME_TOKEN_SECRET in production'
    );
  }

  return 'meet-local-development-token-secret';
}

export function getMeetRealtimeUrl() {
  return resolveMeetRealtimeUrl(
    process.env.NEXT_PUBLIC_MEET_REALTIME_URL || process.env.MEET_REALTIME_URL,
    process.env.NODE_ENV === 'development'
  );
}

export async function supportsSevenDayMeetRooms(): Promise<boolean> {
  try {
    const url = new URL('/health', getMeetRealtimeUrl());
    if (url.protocol === 'wss:') url.protocol = 'https:';
    if (url.protocol === 'ws:') url.protocol = 'http:';
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const response = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return (
      typeof body === 'object' &&
      body !== null &&
      'maxRoomDurationSeconds' in body &&
      body.maxRoomDurationSeconds === MEET_STAFF_ROOM_DURATION_SECONDS
    );
  } catch {
    return false;
  }
}

/**
 * Who a join token speaks for. A person's token always names their account:
 * their connection id may be per device, and the room keeps per-person limits,
 * such as the reaction limit, by account. Server calls act for the room.
 */
type JoinTokenAccount =
  | { service: true; accountId?: string }
  | { service?: false; accountId: string };

export function signMeetJoinToken(
  input: JoinTokenAccount & {
    admission?: MeetRealtimeAdmission;
    maxRoomDurationSeconds?: number;
    maxParticipants?: number;
    maxPublishers?: number;
    maxViewers?: number;
    eventRoom?: ReturnType<
      typeof import('@tuturuuu/utils/meet-event-room-contract').eventRoomTokenPolicy
    >;
    coHost?: boolean;
    participantKind?: 'member' | 'guest';
    displayName?: string;
    meetingApp?: 'meet' | 'parley';
    meetingId: string;
    mode: MeetRealtimeRoomMode;
    role: MeetRealtimeRole;
    userId: string;
    wsId: string;
  }
) {
  if (!input.service && !input.accountId)
    throw new Error('A Meet join token for a person must carry their account');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const payload = meetRealtimeTokenPayloadSchema.parse({
    // Hosts never wait; everyone else defaults to the room's lobby policy.
    admission: input.role === 'host' ? 'open' : (input.admission ?? 'open'),
    displayName: input.displayName,
    eventRoom: input.eventRoom,
    participantKind: input.participantKind,
    exp: Math.floor(expiresAt.getTime() / 1000),
    limits: {
      maxRoomDurationSeconds: input.maxRoomDurationSeconds,
      stream:
        input.maxRoomDurationSeconds === MEET_STAFF_ROOM_DURATION_SECONDS
          ? meetStreamEntitlement('paid')
          : undefined,
      maxParticipants: input.maxParticipants,
      maxPublishers:
        input.maxPublishers ??
        input.maxParticipants ??
        (input.mode === 'webinar' ? 12 : 8),
      maxViewers:
        input.maxViewers ??
        (input.mode === 'webinar' ? 250 : (input.maxParticipants ?? 96)),
      video: {
        defaultCameraEnabled: false,
        maxFrameRate: 24,
        maxHeight: 720,
        maxWidth: 1280,
      },
    },
    meetingId: input.meetingId,
    ...(input.meetingApp ? { meetingApp: input.meetingApp } : {}),
    accountId: input.accountId,
    mode: input.mode,
    role: input.role,
    roomId: `${input.wsId}:${input.meetingId}`,
    scopes: [
      ...getMeetRealtimeScopesForRole(input.role),
      ...(input.coHost && input.role !== 'host' ? ['class:cohost'] : []),
      ...(input.service ? ['meet:server'] : []),
    ],
    userId: input.userId,
    wsId: input.wsId,
  });

  return {
    expiresAt,
    payload,
    token: signMeetRealtimeToken(payload, getMeetRealtimeTokenSecret()),
  };
}

/**
 * The room connection id for a member whose client sends no device id. It is
 * keyed with the realtime secret, so it never exposes the account id and stays
 * stable across reconnects in the room.
 */
export function meetAccountDeviceIdentity(
  accountId: string,
  wsId: string,
  meetingId: string
) {
  return meetAccountDeviceId(
    getMeetRealtimeTokenSecret(),
    `${wsId}:${meetingId}`,
    accountId
  );
}

/** Keep each device distinct while binding it to the authenticated account. */
export async function meetDeviceIdentity(accountId: string, deviceId: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${accountId}:${deviceId}`)
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
