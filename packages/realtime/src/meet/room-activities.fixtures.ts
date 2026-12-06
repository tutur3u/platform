import type { MeetClassFeatures } from './class-features';
import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
} from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import {
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './primitives';
import {
  createMeetPresence,
  createMeetRoomSnapshot,
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
} from './room';
import { MEET_CLASS_COHOST_SCOPE, withMeetRoomAdmin } from './room-admins';
import { startRoomBudget } from './room-budget';
import { applyMeetRoomCommand } from './room-commands';

export const now = '2026-12-06T04:00:00.000Z';
export const at = (ms: number) => new Date(Date.parse(now) + ms).toISOString();
export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const roomId = 'test:live-room-activities';
export const meetingId = '11111111-1111-4111-8111-111111111111';

/** Live activities on for this room. */
export const on: MeetClassFeatures = {
  attendance: false,
  timer: false,
  liveActivityRooms: [roomId],
};
/** The server switch off. */
export const off: MeetClassFeatures = { attendance: false, timer: false };
/** The switch on, but this room is not on the allowlist. */
export const elsewhere: MeetClassFeatures = {
  attendance: false,
  timer: false,
  liveActivityRooms: ['test:another-room'],
};

export const eventRoom = {
  waitingRoom: false,
  allowAnonymousGuests: true,
  recording: false,
  transcription: false,
  mira: false,
  pinnedQr: false,
};

export function token(
  n: number,
  role: 'host' | 'speaker' | 'viewer',
  extra: Record<string, unknown> = {},
  scopes: string[] = []
): MeetRealtimeTokenPayload {
  return meetRealtimeTokenPayloadSchema.parse({
    userId: id(n),
    ...(extra.guest ? {} : { accountId: id(100 + n) }),
    role,
    admission: 'open',
    exp: Date.parse(now) / 1000 + 3600,
    meetingId,
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId,
    limits: { maxParticipants: 50, maxPublishers: 50, maxViewers: 50 },
    scopes: [...getMeetRealtimeScopesForRole(role), ...scopes],
    ...extra,
  });
}

export const host = token(1, 'host');
export const alice = token(2, 'speaker');
export const bob = token(3, 'speaker');
/** A member the room grants the room-admin role to. */
export const granted = token(4, 'speaker');
/** An event-room co-host: the scope its room record signed. */
export const eventCohost = token(5, 'speaker', { eventRoom }, [
  MEET_CLASS_COHOST_SCOPE,
]);
export const guest = token(6, 'speaker', {
  guest: true,
  participantKind: 'guest',
});
/** A guest whose token claims the host role. */
export const guestClaimingHost = token(7, 'host', {
  guest: true,
  participantKind: 'guest',
});
/** A guest whose token claims the co-host scope, in an event room too. */
export const guestClaimingCohost = token(
  8,
  'speaker',
  { guest: true, participantKind: 'guest', eventRoom },
  [MEET_CLASS_COHOST_SCOPE]
);
export const viewer = token(9, 'viewer');

/** A room with these people admitted and `granted` holding room admin. */
export function room(...people: MeetRealtimeTokenPayload[]): MeetRoomSnapshot {
  const state: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    roomAdmins: [granted.accountId!],
  };
  for (const person of people)
    state.presence[person.userId] = createMeetPresence(person, now);
  // A room with people and no time budget is a legacy room and ends itself.
  return startRoomBudget(state, host, Date.parse(now));
}

/** One socket frame, acting as the room resolves the sender's role. */
export function send(
  state: MeetRoomSnapshot,
  actor: MeetRealtimeTokenPayload,
  message: MeetRealtimeClientMessage,
  time = now,
  classFeatures: MeetClassFeatures = on
): MeetRoomOutcome {
  return applyMeetRoomCommand(state, {
    token: withMeetRoomAdmin(state, actor),
    now: time,
    message,
    classFeatures,
    requireAdmission: true,
  });
}

export const start = (
  activityId: string,
  extra: Record<string, unknown> = {}
): MeetRealtimeClientMessage =>
  ({
    type: 'activity.live.start',
    activityId,
    requestId: `start-${activityId}`,
    ...extra,
  }) as MeetRealtimeClientMessage;
export const close = (activityId: string): MeetRealtimeClientMessage => ({
  type: 'activity.live.close',
  activityId,
  requestId: `close-${activityId}`,
});
export const invite = (
  activityId: string,
  targets?: 'everyone' | string[]
): MeetRealtimeClientMessage => ({
  type: 'activity.live.invite',
  activityId,
  requestId: `invite-${activityId}`,
  ...(targets ? { targets } : {}),
});

export const grant = (
  activityId: string,
  value: { all?: boolean; userIds?: string[] },
  requestId = 'grant'
): MeetRealtimeClientMessage => ({
  type: 'activity.live.grant',
  activityId,
  requestId,
  ...value,
});

export const errors = (result: MeetRoomOutcome) =>
  result.reply.flatMap((message) =>
    message.type === 'error' ? [message.error] : []
  );
export const liveIds = (state: MeetRoomSnapshot) =>
  (state.roomActivities ?? []).map((activity) => activity.id);
export const ofType = <Type extends MeetRealtimeServerMessage['type']>(
  messages: MeetRealtimeServerMessage[],
  type: Type
) =>
  messages.filter(
    (message): message is Extract<MeetRealtimeServerMessage, { type: Type }> =>
      message.type === type
  );
