import { admittedMeetAccounts } from './room-presence-accounts';
import { z } from 'zod';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRealtimeServerMessage } from './messages';
import { isMeetRoomAdmin } from './room-admins';
import { currentMiraRoomAcceptance } from './room-mira-acceptance';
import { isCurrentMiraRoomOn, isMiraNoticeStale } from './room-mira-choices';
import { endedNotesSourcesAllowed } from './room-mira-notes-consent';
import type { RoomServiceState } from './room-service';
import {
  isSelfSessionCapturing,
  isSelfSessionLive,
} from './room-self-capture-state';

/**
 * All-participant fence for the meeting's live transcript. The host's browser
 * mixes every participant's audio, so a transcript chunk may reach the
 * provider only while every admitted account, guests included, has chosen
 * Allow on the current notice and holds a current room Mira on under the
 * current room notice and acceptance. A missing, older-version or Decline
 * choice from anyone present, or a Mira choice that is not current, pauses
 * the transcript for everyone.
 */
export const MEET_TRANSCRIPT_NOTICE_VERSION = '2026-11-23-transcript-v1';
export const MEET_TRANSCRIPT_CONSENT_REQUIRED =
  'The live transcript runs after everyone in the meeting allows it.';

export type MeetTranscriptChoice = {
  choice: 'allow' | 'decline';
  version: string;
  meetingId: string;
  accountId: string;
  recordedAt: number;
  revision: number;
  /** Closed for capture. The choice still governs use of saved speech in notes. */
  closedAt?: number;
};
export type MeetTranscriptState = {
  choices: Record<string, MeetTranscriptChoice>;
  nudgedAt?: Record<string, number>;
  captureRevision?: number;
  lastStoppedSessionId?: string;
  /** Recently stopped sessions, newest last; none can be recorded again. */
  stoppedSessionIds?: string[];
  /** The host's running transcript session, shown to everyone as an indicator. */
  active?: {
    accountId: string;
    sessionId: string;
    since: number;
    scoped?: true;
  };
};
export type MeetTranscriptFence = {
  ready: boolean;
  blockedReason?: 'retirement_timeout';
  /** Admitted accounts without a current Allow, never their identities. */
  pending: number;
  /** Admitted accounts whose current choice is Decline. */
  declined: number;
  admitted: number;
};
export type MeetTranscriptConsentView = {
  version: string;
  choice: 'allow' | 'decline' | null;
  fence: MeetTranscriptFence;
  active: boolean;
  activeSince: number | null;
  stoppedSessionId?: string;
  /**
   * Room capture revision. It increases when a choice changes the fence,
   * including a fresh Decline, and when the sampled grant changes.
   */
  captureRevision: number;
  /** A short-lived grant to attach room-capture taps for these devices. */
  captureGrant?: {
    sessionId: string;
    revision: number;
    remainingMs: number;
    participantIds: string[];
  };
  /** Present when the read named chunk sources: every one has a current Allow. */
  sourcesAllowed?: boolean;
  /** Present when the read named a session: it is the running recording. */
  sessionActive?: boolean;
  /**
   * Present when the read named a session: the room still records it as the
   * reader's running session, whether or not the reader is connected now.
   */
  sessionRecorded?: boolean;
  /** Capture mode: host room capture, or each person's own device. */
  mode?: 'room' | 'self';
  session?: {
    sessionId: string;
    protocol: 'legacy' | 'self_v1';
    generation: number;
  } | null;
  /** Host or co-host may change the mode. */
  canManageMode?: boolean;
};

const command = z.discriminatedUnion('action', [
  // `accounts` lists the attributed sources of one audio chunk; each must
  // hold a current Allow and live admission at the room boundary.
  z.object({
    action: z.literal('transcript.consent.read'),
    accounts: z.array(z.uuid()).max(256).optional(),
    // `accounts` are the attributed sources of transcript lines going into
    // notes: each needs a current Allow and Mira on, present or not, and an
    // empty list is refused.
    notes: z.literal(true).optional(),
    // The chunk's session; it must be the room's running recording.
    sessionId: z.uuid().optional(),
    captureRevision: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('transcript.consent.choice'),
    choice: z.enum(['allow', 'decline']),
    version: z.literal(MEET_TRANSCRIPT_NOTICE_VERSION),
    sessionId: z.uuid().nullable().optional(),
  }),
  // Recorded by the Meet Worker when the host's transcript session starts or
  // ends, so every participant sees the indicator.
  z.object({
    action: z.literal('transcript.session'),
    sessionId: z.uuid(),
    active: z.boolean(),
  }),
]);

export function isCurrentTranscriptAllow(
  state: RoomServiceState,
  meetingId: string | undefined,
  accountId: string
) {
  return (
    state.transcriptConsent?.choices[accountId]?.closedAt === undefined &&
    isTranscriptNotesAllowed(state, meetingId, accountId)
  );
}

export function isTranscriptNotesAllowed(
  state: RoomServiceState,
  meetingId: string | undefined,
  accountId: string
) {
  const choice = state.transcriptConsent?.choices[accountId];
  return !!(
    meetingId &&
    choice &&
    choice.choice === 'allow' &&
    choice.accountId === accountId &&
    choice.meetingId === meetingId &&
    choice.version === MEET_TRANSCRIPT_NOTICE_VERSION &&
    Number.isSafeInteger(choice.revision) &&
    choice.revision > 0 &&
    // The Allow counts only while the account's room Mira choice is on under
    // the current room notice and acceptance, checked at every dispatch.
    isCurrentMiraRoomOn(state, meetingId, accountId) &&
    // Mira on under another transcript notice counts as undecided here, so
    // room capture pauses for everyone until the person confirms again.
    !isMiraNoticeStale(state, accountId)
  );
}

const ROOM_CAPTURE_GRANT_MS = 8_000;

export function closeTranscriptCapture(
  current: MeetTranscriptState,
  sessionId: string,
  now: number
): MeetTranscriptState {
  return {
    ...current,
    active: undefined,
    choices: closeTranscriptChoices(current.choices, now),
    captureRevision: Math.max(now, (current.captureRevision ?? 0) + 1),
    lastStoppedSessionId: sessionId,
    stoppedSessionIds: [
      ...(current.stoppedSessionIds ?? []).filter((id) => id !== sessionId),
      sessionId,
    ].slice(-STOPPED_SESSIONS_KEPT),
  };
}

/** How many stopped session ids the room remembers. */
const STOPPED_SESSIONS_KEPT = 32;

const wasStopped = (current: MeetTranscriptState, sessionId: string) =>
  current.lastStoppedSessionId === sessionId ||
  !!current.stoppedSessionIds?.includes(sessionId);

/**
 * Closes every open Allow so the next session asks again. A Decline is never
 * closed here: it stays in force across Stop and Start until the person
 * changes it themselves.
 */
export function closeTranscriptChoices(
  choices: MeetTranscriptState['choices'],
  now: number,
  except?: string
) {
  return Object.fromEntries(
    Object.entries(choices).map(([id, choice]) => [
      id,
      id === except ||
      choice.closedAt !== undefined ||
      choice.choice === 'decline'
        ? choice
        : { ...choice, closedAt: now },
    ])
  );
}

function retainedAudio(
  state: RoomServiceState,
  connectedUsers?: ReadonlySet<string>
): 'retiring' | 'retirement_timeout' | undefined {
  if (!connectedUsers) return undefined;
  if (
    state.budget?.pendingPublications?.some(
      (track) =>
        track.userId !== MEET_ASSISTANT_USER_ID &&
        track.kind !== 'video' &&
        track.kind !== 'screen'
    )
  )
    return state.budget.cleanupStopped ? 'retirement_timeout' : 'retiring';
  return Object.values(state.tracks).some(
    (track) =>
      track.userId !== MEET_ASSISTANT_USER_ID &&
      track.kind !== 'video' &&
      track.kind !== 'screen' &&
      !connectedUsers.has(track.userId)
  )
    ? 'retiring'
    : undefined;
}

export function meetTranscriptFence(
  state: RoomServiceState,
  meetingId: string | undefined,
  connectedUsers?: ReadonlySet<string>
): MeetTranscriptFence {
  const accounts = admittedMeetAccounts(state, connectedUsers);
  const pending = accounts.filter(
    (accountId) => !isCurrentTranscriptAllow(state, meetingId, accountId)
  );
  const declined = pending.filter((accountId) => {
    const choice = state.transcriptConsent?.choices[accountId];
    return (
      choice?.choice === 'decline' &&
      choice.closedAt === undefined &&
      choice.version === MEET_TRANSCRIPT_NOTICE_VERSION &&
      choice.meetingId === meetingId
    );
  }).length;
  const retirement = retainedAudio(state, connectedUsers);
  return {
    ...(retirement === 'retirement_timeout'
      ? { blockedReason: retirement }
      : {}),
    ready:
      !state.ended &&
      accounts.length > 0 &&
      pending.length === 0 &&
      !retirement,
    pending: pending.length,
    declined,
    admitted: accounts.length,
  };
}

function sessionView(
  state: RoomServiceState,
  now: number
): NonNullable<MeetTranscriptConsentView['session']> | null {
  const self = state.selfCapture?.session;
  if (!state.ended && isSelfSessionLive(self, now))
    return {
      sessionId: self.sessionId,
      protocol: 'self_v1',
      generation: self.generation,
    };
  const active = state.ended ? undefined : state.transcriptConsent?.active;
  // An ended or expired self_v1 session never shows as a legacy one.
  return active && active.sessionId !== self?.sessionId
    ? { sessionId: active.sessionId, protocol: 'legacy', generation: 0 }
    : null;
}

/** A recorded self_v1 session never admits room-mix chunks. */
const isSelfSession = (state: RoomServiceState, sessionId: string) =>
  state.selfCapture?.session?.sessionId === sessionId;

function view(
  state: RoomServiceState,
  meetingId: string | undefined,
  accountId: string,
  token?: MeetRealtimeTokenPayload,
  now = Date.now(),
  connectedUsers?: ReadonlySet<string>,
  transcriptExpiresAt = Infinity
): MeetTranscriptConsentView {
  const own = state.transcriptConsent?.choices[accountId];
  const indicator = state.ended ? undefined : state.transcriptConsent?.active;
  const self = state.selfCapture?.session;
  // A self_v1 session shows as running only while it is live and active.
  const active =
    indicator?.sessionId === self?.sessionId &&
    !isSelfSessionCapturing(self, now)
      ? undefined
      : indicator;
  const fence = meetTranscriptFence(state, meetingId, connectedUsers);
  const remainingMs = Math.max(
    0,
    Math.min(ROOM_CAPTURE_GRANT_MS, transcriptExpiresAt - now)
  );
  // A grant needs time left on every member's connection lease, so a room
  // with an unleased member, or no lease at all, grants nothing.
  const captureGrant =
    token?.role === 'host' &&
    active &&
    connectedUsers &&
    admittedMeetAccounts(state, connectedUsers).includes(accountId) &&
    fence.ready &&
    remainingMs > 0 &&
    state.selfCapture?.mode !== 'self'
      ? {
          sessionId: active.sessionId,
          revision: state.transcriptConsent?.captureRevision ?? 0,
          remainingMs,
          participantIds: Object.values(state.presence)
            .filter(
              (person) =>
                connectedUsers.has(person.userId) &&
                !state.waiting[person.userId]
            )
            .map((person) => person.userId),
        }
      : undefined;
  return {
    ...(captureGrant ? { captureGrant } : {}),
    captureRevision: state.transcriptConsent?.captureRevision ?? 0,
    mode: state.selfCapture?.mode ?? 'room',
    session: sessionView(state, now),
    canManageMode:
      !!token &&
      token.guest !== true &&
      token.participantKind !== 'guest' &&
      isMeetRoomAdmin(token),
    version: MEET_TRANSCRIPT_NOTICE_VERSION,
    choice:
      own?.version === MEET_TRANSCRIPT_NOTICE_VERSION &&
      own.closedAt === undefined &&
      own.meetingId === meetingId
        ? own.choice
        : null,
    fence,
    active: !!active,
    activeSince: active?.since ?? null,
    stoppedSessionId: state.transcriptConsent?.lastStoppedSessionId,
  };
}

/** The transcript consent view of the token's own account. */
export function meetTranscriptConsentView(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  now = Date.now(),
  connectedUsers?: ReadonlySet<string>
) {
  return view(
    state,
    token.meetingId,
    token.accountId ?? token.userId,
    token,
    now,
    connectedUsers
  );
}

/**
 * Handles transcript consent commands, or returns null for any other command.
 * Every command comes from the Meet Worker (`meet:server`) on behalf of the
 * signed-in or guest account in the token; nobody can choose for someone else.
 */
export function applyMeetTranscriptConsent(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  now = Date.now(),
  connectedUsers?: ReadonlySet<string>,
  transcriptExpiresAt?: number
): {
  state: RoomServiceState;
  body: unknown;
  status?: number;
  messages?: MeetRealtimeServerMessage[];
} | null {
  const parsed = command.safeParse(input);
  if (!parsed.success) return null;
  if (!token.scopes.includes('meet:server'))
    return { state, body: { error: 'Forbidden' }, status: 403 };
  const accountId = token.accountId ?? token.userId;
  const meetingId = token.meetingId;
  const reply = (next: RoomServiceState) => ({
    state: next,
    body: view(
      next,
      meetingId,
      accountId,
      token,
      now,
      connectedUsers,
      transcriptExpiresAt
    ),
  });
  const current = state.transcriptConsent ?? { choices: {} };
  const nextRevision = () => Math.max(now, (current.captureRevision ?? 0) + 1);
  if (parsed.data.action === 'transcript.session') {
    const { sessionId, active } = parsed.data;
    // Ending is always recorded, even after the host left, so the indicator
    // never outlives the session. Only the session's own host clears it.
    if (!active) {
      if (
        current.active?.sessionId !== sessionId ||
        current.active.accountId !== accountId
      )
        return reply(state);
      return {
        ...reply({
          ...state,
          transcriptConsent: closeTranscriptCapture(current, sessionId, now),
        }),
        messages: [{ type: 'transcript.session.changed', sessionId, active }],
      };
    }
    if (token.role !== 'host')
      return { state, body: { error: 'Forbidden' }, status: 403 };
    if (
      state.ended ||
      !admittedMeetAccounts(state, connectedUsers).includes(accountId)
    )
      return {
        state,
        body: { error: 'Join an active meeting first' },
        status: 403,
      };
    if (current.active?.sessionId === sessionId) return reply(state);
    if (current.active || wasStopped(current, sessionId))
      return {
        state,
        body: { error: 'Transcript session changed' },
        status: 409,
      };
    // The session needs only its starter's Allow: the others are asked once
    // it shows, so requiring theirs here would leave no way to give it. A
    // capture grant, every chunk and notes each require every Allow, so the
    // session stays paused with nothing captured until then.
    if (
      !connectedUsers ||
      !isCurrentTranscriptAllow(state, meetingId, accountId)
    )
      return {
        state,
        body: {
          error: MEET_TRANSCRIPT_CONSENT_REQUIRED,
          code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
        },
        status: 409,
      };
    return {
      ...reply({
        ...state,
        transcriptConsent: {
          ...current,
          choices: closeTranscriptChoices(current.choices, now, accountId),
          captureRevision: nextRevision(),
          active: { accountId, sessionId, since: now, scoped: true },
        },
      }),
      messages: [{ type: 'transcript.session.changed', sessionId, active }],
    };
  }
  // Once the room has ended, notes sources are answered to the meeting host
  // from the snapshot the room took when it ended, and from nothing else.
  if (
    state.ended &&
    token.role === 'host' &&
    parsed.data.action === 'transcript.consent.read' &&
    parsed.data.notes
  )
    return {
      state,
      body: {
        sourcesAllowed: endedNotesSourcesAllowed(
          state,
          token,
          parsed.data.accounts ?? []
        ),
      },
    };
  const admitted = admittedMeetAccounts(state).includes(accountId);
  if (!admitted || state.ended)
    return {
      state,
      body: { error: 'Join an active meeting first' },
      status: 403,
    };
  if (parsed.data.action === 'transcript.consent.read') {
    const { accounts: sources, sessionId, captureRevision } = parsed.data;
    const result = reply(state);
    if (sources && parsed.data.notes)
      return {
        ...result,
        body: {
          ...result.body,
          sourcesAllowed:
            !!currentMiraRoomAcceptance(state) &&
            sources.length > 0 &&
            sources.every((source) =>
              isTranscriptNotesAllowed(state, meetingId, source)
            ),
        },
      };
    if (!sources && !sessionId) return result;
    return {
      ...result,
      body: {
        ...result.body,
        ...(sources
          ? {
              sourcesAllowed:
                sources.length > 0 &&
                result.body.fence.ready &&
                (captureRevision === undefined ||
                  captureRevision === result.body.captureGrant?.revision) &&
                sources.every(
                  (source) =>
                    isCurrentTranscriptAllow(state, meetingId, source) &&
                    (!connectedUsers ||
                      admittedMeetAccounts(state, connectedUsers).includes(
                        source
                      ))
                ),
            }
          : {}),
        ...(sessionId
          ? (() => {
              const recorded =
                !state.ended &&
                current.active?.sessionId === sessionId &&
                current.active.accountId === accountId &&
                !isSelfSession(state, sessionId);
              return {
                sessionActive:
                  recorded &&
                  (!connectedUsers ||
                    admittedMeetAccounts(state, connectedUsers).includes(
                      accountId
                    )),
                sessionRecorded: recorded,
              };
            })()
          : {}),
      },
    };
  }
  const choice = parsed.data.choice;
  if (
    choice === 'allow' &&
    (current.active?.scoped || current.lastStoppedSessionId) &&
    (current.active
      ? parsed.data.sessionId !== current.active.sessionId
      : state.selfCapture?.mode === 'self' ||
        token.role !== 'host' ||
        parsed.data.sessionId !== null)
  )
    return {
      state,
      body: {
        error: 'Transcript session changed',
        code: 'MEET_TRANSCRIPT_NOT_ACTIVE',
      },
      status: 409,
    };
  const own = current.choices[accountId];
  if (
    own?.choice === choice &&
    own.closedAt === undefined &&
    own.version === MEET_TRANSCRIPT_NOTICE_VERSION &&
    own.meetingId === meetingId
  )
    return reply(state);
  return reply({
    ...state,
    transcriptConsent: {
      ...current,
      // A new choice, including a fresh Decline, fences completions that
      // already read the previous revision.
      captureRevision: nextRevision(),
      choices: {
        ...current.choices,
        [accountId]: {
          choice,
          version: MEET_TRANSCRIPT_NOTICE_VERSION,
          meetingId: meetingId ?? '',
          accountId,
          recordedAt: now,
          revision: (own?.revision ?? 0) + 1,
        },
      },
    },
  });
}
