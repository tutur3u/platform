/**
 * Activity-lead fixtures: a room with a host, a granted co-host and every
 * kind of attendee who must not lead, and a frame helper that acts the way
 * the Durable Object does: the stored signed token is recomputed against the
 * room's grant list on every frame, then run through the command executor.
 */
import { MeetCommandExecutor } from './command-executor';
import {
  type MeetRealtimeClientMessage,
  meetRealtimeClientMessageSchema,
} from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import {
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './primitives';
import {
  admitOrHold,
  createMeetPresence,
  createMeetRoomSnapshot,
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
} from './room';
import { MEET_CLASS_COHOST_SCOPE, withMeetRoomAdmin } from './room-admins';

export const now = '2026-12-06T04:00:00.000Z';
const id = (n: number) =>
  `7a1c2e3f-4b5d-4e6f-8a9b-${String(n).padStart(12, '0')}`;

const EVENT_ROOM_POLICY = {
  waitingRoom: false,
  allowAnonymousGuests: false,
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
    accountId: id(100 + n),
    displayName: `person ${n}`,
    role,
    admission: 'open',
    exp: 2_000_000_000,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId: 'test:activity-lead',
    limits: { maxParticipants: 20, maxPublishers: 20, maxViewers: 20 },
    scopes: [...getMeetRealtimeScopesForRole(role), ...scopes],
    ...extra,
  });
}

export const host = token(1, 'host');
/** A signed-in attendee the host grants the room-admin role in `room()`. */
export const cohost = token(2, 'speaker');
/** An event room co-host: the room record (`co_host_ids`) signed the scope. */
export const eventCohost = token(
  3,
  'speaker',
  { eventRoom: EVENT_ROOM_POLICY },
  [MEET_CLASS_COHOST_SCOPE]
);
export const member = token(4, 'speaker');
export const webinarSpeaker = token(5, 'speaker', { mode: 'webinar' });
export const viewer = token(6, 'viewer');
const { accountId: _a7, ...guestBase } = token(7, 'speaker', { guest: true }, [
  MEET_CLASS_COHOST_SCOPE,
]);
/** An anonymous guest whose token claims the room-admin scope. */
export const guestClaimingCohost = guestBase as MeetRealtimeTokenPayload;
const { accountId: _a8, ...guestHostBase } = token(8, 'host', { guest: true });
/** An anonymous guest whose token claims the host role. */
export const guestClaimingHost = guestHostBase as MeetRealtimeTokenPayload;
/** Signed with the room-admin scope, never on this room's grant list. */
export const forgedCohost = token(9, 'speaker', {}, [MEET_CLASS_COHOST_SCOPE]);
/** Waits in the lobby, for the admission checks. */
export const lobbyMember = token(10, 'speaker', { admission: 'lobby' });

export const leads = { host, cohost, eventCohost };
export const nonLeads = {
  member,
  webinarSpeaker,
  viewer,
  guestClaimingCohost,
  guestClaimingHost,
  forgedCohost,
};

export type Frame = Record<string, unknown> & { type: string };

/** One socket frame from `signed`, acted on the way the room acts on it. */
export async function frame(
  state: MeetRoomSnapshot,
  signed: MeetRealtimeTokenPayload,
  input: Frame
): Promise<MeetRoomOutcome> {
  const message = meetRealtimeClientMessageSchema.parse(
    input
  ) as MeetRealtimeClientMessage;
  let result: MeetRoomOutcome | undefined;
  await new MeetCommandExecutor().run(
    {
      message,
      token: withMeetRoomAdmin(state, signed),
      now,
      notesEligible: true,
    },
    {
      read: () => state,
      commit: (outcome: MeetRoomOutcome) => {
        result = outcome;
      },
      runSfu: async () => ({}),
    }
  );
  if (!result) throw new Error(`no outcome for ${input.type}`);
  return result;
}

export const errorOf = (result: MeetRoomOutcome) =>
  result.reply.find(
    (entry): entry is { type: 'error'; error: string } =>
      (entry as { type?: string }).type === 'error'
  )?.error;

/**
 * Everyone admitted, the co-host granted by the host, the lobby member
 * waiting, and one question on the Q&A board.
 */
export async function room(): Promise<MeetRoomSnapshot> {
  let state = createMeetRoomSnapshot();
  for (const person of [
    host,
    cohost,
    eventCohost,
    member,
    webinarSpeaker,
    viewer,
    forgedCohost,
  ])
    state = admitOrHold(state, withMeetRoomAdmin(state, person), now).state;
  // Anonymous guests are seated directly; the gates under test come after.
  for (const person of [guestClaimingCohost, guestClaimingHost])
    state = {
      ...state,
      presence: {
        ...state.presence,
        [person.userId]: createMeetPresence(person, now),
      },
    };
  state = admitOrHold(state, lobbyMember, now).state;
  state = (
    await frame(state, host, {
      type: 'participant.roomAdmin',
      userId: cohost.userId,
      admin: true,
      requestId: 'grant',
    })
  ).state;
  state = (
    await frame(state, member, {
      type: 'qa.ask',
      text: 'What is next?',
      requestId: 'ask',
    })
  ).state;
  return state;
}

export const questionId = (state: MeetRoomSnapshot) => {
  const question = (state as { liveQa?: { questions: { id: string }[] } })
    .liveQa?.questions[0];
  if (!question) throw new Error('no question');
  return question.id;
};

export const summon: Frame = {
  type: 'navigation.request',
  mode: 'summon',
  targets: [member.userId],
  view: { surface: 'stage' },
  requestId: 'summon',
};
export const closeActivity: Frame = {
  type: 'navigation.request',
  mode: 'activity.close',
  targets: 'everyone',
  view: { surface: 'tool', toolId: 'polls' },
  requestId: 'close',
};
export const ACTIVITY_SETTINGS = [
  { advancedTools: 'everyone' },
  { navigationAutoAccept: false },
  { defaultActivity: 'tool:polls' },
] as const;
export const settingsFrame = (settings: Record<string, unknown>): Frame => ({
  type: 'room.settings.update',
  settings,
  requestId: 'settings',
});
