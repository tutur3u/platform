import { MEET_CLASS_COHOST_SCOPE } from './class-timer';
import { z } from 'zod';
import type { MeetRealtimeTokenPayload } from './primitives';
import { admittedMeetAccounts } from './room-presence-accounts';
import type { MeetAccountAlias } from './room-viewer-identity';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import {
  isCurrentTranscriptAllow,
  MEET_TRANSCRIPT_NOTICE_VERSION,
} from './room-transcript-consent';

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('transcript.host.pending') }),
  z.object({
    action: z.literal('transcript.host.nudge'),
    participantId: z.uuid(),
  }),
]);

const NUDGE_COOLDOWN_MS = 60_000;
const MAX_NUDGE_TARGETS = 256;

// The room-admin resolver also supports signed integration co-hosts.
function isMeetRoomAdmin(actor: {
  role: string;
  scopes?: readonly string[];
  guest?: boolean;
  roomAdmin?: boolean;
}) {
  return (
    actor.role === 'host' ||
    (!actor.guest &&
      (actor.roomAdmin || actor.scopes?.includes(MEET_CLASS_COHOST_SCOPE)))
  );
}

export function applyTranscriptHostCommand(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  connectedUsers: ReadonlySet<string>,
  now: number,
  accountAlias?: MeetAccountAlias
): RoomServiceResult | null {
  const parsed = command.safeParse(input);
  if (!parsed.success) return null;
  const fail = (status: number, error: string) => ({
    state,
    status,
    body: { error },
  });
  const actorId = token.accountId ?? token.userId;
  const roomAdmin =
    'roomAdmins' in state &&
    Array.isArray(state.roomAdmins) &&
    state.roomAdmins.includes(actorId);
  if (
    state.ended ||
    token.guest ||
    token.participantKind === 'guest' ||
    !isMeetRoomAdmin({ ...token, roomAdmin }) ||
    !token.scopes.includes('meet:server') ||
    !admittedMeetAccounts(state, connectedUsers).includes(
      token.accountId ?? token.userId
    )
  )
    return fail(
      403,
      'Only connected room admins may manage transcript consent'
    );

  if (!accountAlias) return fail(503, 'Room consent is unavailable');
  const consent = state.transcriptConsent ?? { choices: {} };
  const pending = new Map<
    string,
    { participantId: string; displayName: string; userId: string }
  >();
  for (const person of Object.values(state.presence)) {
    if (!connectedUsers.has(person.userId) || state.waiting[person.userId])
      continue;
    const account = person.accountId ?? person.userId;
    const choice = consent.choices[account];
    if (
      isCurrentTranscriptAllow(state, token.meetingId, account) ||
      (choice?.choice === 'decline' &&
        choice.version === MEET_TRANSCRIPT_NOTICE_VERSION &&
        choice.meetingId === token.meetingId)
    )
      continue;
    const participantId = accountAlias(token.roomId, account);
    if (participantId !== undefined)
      pending.set(account, {
        participantId,
        displayName: person.displayName,
        userId: person.userId,
      });
  }
  const message = parsed.data;
  if (message.action === 'transcript.host.pending')
    return {
      state,
      body: {
        pending: [...pending.values()].map(
          ({ participantId, displayName }) => ({ participantId, displayName })
        ),
      },
    };
  const target = [...pending.entries()].find(
    ([, person]) => person.participantId === message.participantId
  );
  if (!target) return fail(404, 'Participant is no longer pending');
  const [account, person] = target;

  const nudgedAt = Object.fromEntries(
    Object.entries(consent.nudgedAt ?? {}).filter(
      ([, at]) => now - at < NUDGE_COOLDOWN_MS
    )
  );
  if (
    nudgedAt[account] !== undefined ||
    Object.keys(nudgedAt).length >= MAX_NUDGE_TARGETS
  )
    return { ...fail(429, 'Try again later'), retryAfterSeconds: 60 };

  return {
    state: {
      ...state,
      transcriptConsent: {
        ...consent,
        nudgedAt: { ...nudgedAt, [account]: now },
      },
    },
    body: { ok: true },
    directMessages: [
      {
        userId: person.userId,
        message: { type: 'transcript.consent.nudged' },
      },
    ],
  };
}
