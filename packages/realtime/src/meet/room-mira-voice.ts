import { z } from 'zod';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import type {
  MeetRealtimeRoomTrack,
  MeetRealtimeServerMessage,
} from './messages';
import { meetTrackKind } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import {
  canAcceptMiraRoom,
  currentMiraRoomAcceptance,
} from './room-mira-acceptance';
import { isCurrentMiraRoomOn } from './room-mira-choices';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import { meetTrackKey } from './room-tracks';
import { roomVoiceSourceTrack } from './room-voice-adapter-contracts';
import {
  postSpokenMiraAnswer,
  spokenMiraAnswer,
  spokenMiraFence,
} from './room-voice-spoken';

export const MIRA_ROOM_VOICE_MAX_MS = 5 * 60_000;
export const MIRA_ROOM_VOICE_MAX_SOURCES = 4;
const MIRA_ROOM_VOICE_START_MS = 12_000;

export function isMeetRoomVoiceEnabled(value: string | undefined) {
  return value === undefined || value === 'true';
}

type VoiceMode = 'addressed' | 'proactive';
export type RoomMiraVoicePhase =
  | 'listening'
  | 'hearing-you'
  | 'thinking'
  | 'speaking';

export type RoomMiraVoiceState = {
  id: string;
  ownerId: string;
  acceptanceRevision: number;
  expiresAt: number;
  startDeadline?: number;
  mode: VoiceMode;
  muted: boolean;
  speaking: boolean;
  phase?: RoomMiraVoicePhase;
  inputLevel?: number;
  consent: Record<string, number>;
  publication?: MeetRealtimeRoomTrack;
  sourceSlots?: {
    revision: number;
    slots: z.infer<typeof roomVoiceSourceTrack>[];
    atCapacity: boolean;
  };
};

export type RoomMiraVoiceView = Pick<
  RoomMiraVoiceState,
  'id' | 'expiresAt' | 'mode' | 'muted' | 'speaking' | 'phase' | 'inputLevel'
> & {
  consentedCount?: number;
  hearingSelf?: true;
  slotRevision?: number;
};

/** Why the room voice session ended, so the room can say why Mira left. */
export const ROOM_MIRA_VOICE_END_REASONS = [
  'reopen-limit',
  'idle',
  'expired',
  'budget',
  'plan',
  'payer',
  'provider',
  'connect',
  'failed',
] as const;
export type RoomMiraVoiceEndReason =
  (typeof ROOM_MIRA_VOICE_END_REASONS)[number];

export type RoomMiraVoiceMessage =
  | {
      type: 'mira.voice';
      voice: RoomMiraVoiceView | null;
      endReason?: RoomMiraVoiceEndReason;
    }
  | { type: 'mira.voice.caption'; sessionId: string; text: string }
  | { type: 'mira.voice.spoken-missed'; turnId: string };

const controlSchemas = [
  z.strictObject({
    action: z.literal('invite'),
    mode: z.enum(['addressed', 'proactive']).default('addressed'),
  }),
  z.strictObject({ action: z.literal('mute'), muted: z.boolean() }),
  z.strictObject({
    action: z.literal('mode'),
    mode: z.enum(['addressed', 'proactive']),
  }),
  z.strictObject({ action: z.literal('remove') }),
  z.strictObject({
    action: z.literal('consent'),
    sessionId: z.uuid(),
    allowed: z.boolean(),
  }),
] as const;

export const roomVoiceControl = z.discriminatedUnion('action', controlSchemas);
const voiceScope = { scope: z.literal('meeting-voice') };
const [, mute, mode, remove, consent] = controlSchemas;

const voiceCommand = z.discriminatedUnion('action', [
  mute.extend({ ...voiceScope, sessionId: z.uuid() }),
  mode.extend({ ...voiceScope, sessionId: z.uuid() }),
  remove.extend({ ...voiceScope, sessionId: z.uuid() }),
  consent.extend(voiceScope),
  z.strictObject({
    action: z.literal('invite'),
    scope: z.literal('meeting-voice'),
    sessionId: z.uuid(),
    mode: z.enum(['addressed', 'proactive']),
  }),
  z.strictObject({
    action: z.literal('state'),
    scope: z.literal('meeting-voice'),
  }),
  z.strictObject({
    action: z.literal('sync'),
    scope: z.literal('meeting-voice'),
    sessionId: z.uuid(),
    includeAccount: z.literal(true).optional(),
  }),
  z.strictObject({
    action: z.literal('source-slots'),
    ...voiceScope,
    sessionId: z.uuid(),
    slots: z.array(roomVoiceSourceTrack).max(MIRA_ROOM_VOICE_MAX_SOURCES),
    atCapacity: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('track'),
    scope: z.literal('meeting-voice'),
    sessionId: z.uuid(),
    publisherId: z.string().regex(/^[a-z0-9_-]{1,128}$/iu),
    trackName: z.string().regex(/^mira-[a-z0-9-]{1,80}-audio$/u),
  }),
  z.strictObject({
    action: z.literal('activity'),
    scope: z.literal('meeting-voice'),
    sessionId: z.uuid(),
    speaking: z.boolean(),
    phase: z
      .enum(['listening', 'hearing-you', 'thinking', 'speaking'])
      .optional(),
    inputLevel: z.number().int().min(0).max(100).optional(),
    source: z.string().min(1).max(385).optional(),
    caption: z.string().trim().min(1).max(500).optional(),
  }),
  z.strictObject({
    action: z.literal('spoken-missed'),
    ...voiceScope,
    sessionId: z.uuid(),
    source: z.string().min(1).max(385),
    turnId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('spoken-answer'),
    ...voiceScope,
    sessionId: z.uuid(),
    answer: spokenMiraAnswer,
  }),
  z.strictObject({
    action: z.literal('end'),
    scope: z.literal('meeting-voice'),
    sessionId: z.uuid(),
    reason: z.enum(ROOM_MIRA_VOICE_END_REASONS).optional(),
  }),
]);

export function roomMiraVoiceView(
  voice: RoomMiraVoiceState
): RoomMiraVoiceView {
  const { id, expiresAt, mode, muted, speaking, phase, inputLevel } = voice;
  const consentedCount = Object.keys(voice.consent).length;
  return {
    id,
    expiresAt,
    mode,
    muted,
    speaking,
    ...(phase !== undefined
      ? { phase: phase === 'hearing-you' ? 'listening' : phase }
      : {}),
    ...(inputLevel !== undefined ? { inputLevel: 0 } : {}),
    ...(consentedCount > 0 ? { consentedCount } : {}),
    ...(voice.sourceSlots ? { slotRevision: voice.sourceSlots.revision } : {}),
  };
}

export function closeRoomMiraVoice(
  state: RoomServiceState,
  endReason?: RoomMiraVoiceEndReason
): RoomServiceResult {
  const track = state.miraVoice?.publication;
  const tracks = { ...state.tracks };
  if (track) delete tracks[meetTrackKey(track)];
  return {
    state: { ...state, miraVoice: undefined, tracks },
    body: { voice: null },
    messages: [
      { type: 'mira.voice', voice: null, ...(endReason ? { endReason } : {}) },
      ...(track
        ? [
            {
              type: 'track.closed' as const,
              sessionId: track.sessionId,
              userId: track.userId,
              tracks: [track],
            },
          ]
        : []),
    ],
  };
}

export function roomVoiceSources(
  state: RoomServiceState,
  token: Pick<MeetRealtimeTokenPayload, 'meetingId'>,
  voice: RoomMiraVoiceState,
  connected: ReadonlySet<string>
) {
  const used = new Set<string>();
  return Object.values(state.tracks).flatMap((track) => {
    const person = state.presence[track.userId];
    const account = person?.accountId ?? person?.userId;
    if (
      used.size >= MIRA_ROOM_VOICE_MAX_SOURCES ||
      !person ||
      person.guest ||
      !account ||
      used.has(account) ||
      voice.consent[account] !== state.miraRoom?.choices[account]?.revision ||
      !connected.has(track.userId) ||
      !isCurrentMiraRoomOn(state, token.meetingId, account) ||
      track.kind !== 'audio' ||
      !track.trackName ||
      meetTrackKind({ trackName: track.trackName }) !== 'audio'
    )
      return [];
    used.add(account);
    return [
      {
        sessionId: track.sessionId,
        trackName: track.trackName,
        accountId: account,
        userId: track.userId,
      },
    ];
  });
}

export function applyRoomMiraVoice(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  raw: unknown,
  enabled: boolean,
  connected: ReadonlySet<string>,
  now = Date.now(),
  proactiveEnabled = true,
  transcriptUsers = connected,
  transcriptExpiresAt = Infinity
): RoomServiceResult | null {
  const parsed = voiceCommand.safeParse(raw);
  if (!parsed.success) return null;
  const fail = (status: number, code: string) => ({
    state,
    body: { error: code, code },
    status,
  });
  if (!token.scopes.includes('meet:server'))
    return fail(403, 'permission_denied');
  if (token.eventRoom?.mira === false)
    return fail(403, 'event_room_feature_disabled');
  const command = parsed.data;
  const account = token.accountId ?? token.userId;
  const current = state.miraVoice;
  const acceptance = currentMiraRoomAcceptance(state);
  const valid =
    enabled &&
    current &&
    current.expiresAt > now &&
    (current.startDeadline === undefined || current.startDeadline > now) &&
    current.acceptanceRevision === acceptance?.revision;
  const signedWorker = token.scopes.includes('meet:live-server');
  const service = signedWorker && current?.ownerId === account;
  if (command.action === 'end' && signedWorker) {
    if (!current || current.id !== command.sessionId)
      return { state, body: { voice: null } };
    return service
      ? closeRoomMiraVoice(state, command.reason)
      : fail(403, 'permission_denied');
  }
  if (!enabled || state.ended) return fail(403, 'operator_disabled');
  const present = Object.values(state.presence).some(
    (p) => (p.accountId ?? p.userId) === account && connected.has(p.userId)
  );
  if (!present && !service) return fail(403, 'permission_denied');

  const withVoice = (
    voice: RoomMiraVoiceState,
    messages: MeetRealtimeServerMessage[] = []
  ): RoomServiceResult => ({
    state: { ...state, miraVoice: voice },
    body: { voice: roomMiraVoiceView(voice) },
    messages: [
      { type: 'mira.voice', voice: roomMiraVoiceView(voice) },
      ...messages,
    ],
  });

  if (command.action === 'state') {
    const closed = !valid && current ? closeRoomMiraVoice(state) : undefined;
    const consented = Boolean(
      valid &&
      current.consent[account] &&
      current.consent[account] === state.miraRoom?.choices[account]?.revision &&
      isCurrentMiraRoomOn(state, token.meetingId, account)
    );
    const sourceSlots = valid ? current.sourceSlots : undefined;
    const sourceUserId =
      valid && consented && sourceSlots
        ? roomVoiceSources(state, token, current, connected).find(
            (source) =>
              source.accountId === account &&
              sourceSlots.slots.some(
                (slot) =>
                  slot.sessionId === source.sessionId &&
                  slot.trackName === source.trackName
              )
          )?.userId
        : undefined;
    return {
      ...(closed ?? { state }),
      body: {
        voice: valid ? roomMiraVoiceView(current) : null,
        consented,
        hasSourceSlot: sourceUserId !== undefined,
        ...(sourceUserId ? { sourceUserId } : {}),
        sourceCapacityReached:
          consented && !sourceUserId && sourceSlots?.atCapacity === true,
        canManage: canAcceptMiraRoom(state, token),
      },
    };
  }
  if (command.action === 'invite') {
    if (!canAcceptMiraRoom(state, token)) return fail(403, 'permission_denied');
    if (!acceptance || !isCurrentMiraRoomOn(state, token.meetingId, account))
      return fail(409, 'MIRA_ROOM_CONSENT_REQUIRED');
    // The active session must finish teardown before another can take its slot.
    if (current) return fail(409, 'MIRA_ROOM_VOICE_ACTIVE');
    const invited = withVoice({
      id: command.sessionId,
      ownerId: account,
      acceptanceRevision: acceptance.revision,
      expiresAt: now + MIRA_ROOM_VOICE_MAX_MS,
      startDeadline: now + MIRA_ROOM_VOICE_START_MS,
      mode: command.mode,
      muted: false,
      speaking: false,
      consent: {},
    });
    // The Worker pins the provider session to the room's meeting language.
    return {
      ...invited,
      body: {
        voice: roomMiraVoiceView(invited.state.miraVoice as RoomMiraVoiceState),
        language: state.settings?.assistantLanguage,
      },
    };
  }
  if (!valid) return fail(409, 'MIRA_ROOM_VOICE_ENDED');
  if (command.action === 'consent') {
    if (command.sessionId !== current.id)
      return fail(409, 'MIRA_ROOM_VOICE_ENDED');
    if (
      !present ||
      (command.allowed && !isCurrentMiraRoomOn(state, token.meetingId, account))
    )
      return fail(403, 'MIRA_ROOM_CONSENT_REQUIRED');
    const consent = { ...current.consent };
    const revision = state.miraRoom?.choices[account]?.revision;
    if (command.allowed && revision) consent[account] = revision;
    else delete consent[account];
    return withVoice({ ...current, consent });
  }
  if (
    command.action === 'mute' ||
    command.action === 'mode' ||
    command.action === 'remove'
  ) {
    if (!canAcceptMiraRoom(state, token)) return fail(403, 'permission_denied');
    if (command.sessionId !== current.id)
      return fail(409, 'MIRA_ROOM_VOICE_ENDED');
    if (command.action === 'remove') return closeRoomMiraVoice(state);
    return withVoice(
      command.action === 'mute'
        ? {
            ...current,
            muted: command.muted,
            speaking: false,
            ...(current.phase !== undefined
              ? { phase: 'listening' as const, inputLevel: 0 }
              : {}),
          }
        : { ...current, mode: command.mode }
    );
  }
  if (!service || command.sessionId !== current.id)
    return fail(403, 'permission_denied');
  if (command.action === 'spoken-missed') {
    if (token.scopes.includes('meet:private-mira'))
      return fail(403, 'permission_denied');
    const slot = current.sourceSlots?.slots.find(
      ({ sessionId, trackName }) =>
        `${sessionId}/${trackName}` === command.source
    );
    const source =
      slot &&
      Object.values(state.tracks).find(
        (track) =>
          track.kind === 'audio' &&
          track.sessionId === slot.sessionId &&
          track.trackName === slot.trackName
      );
    const participant = source && state.presence[source.userId];
    if (
      !participant ||
      participant.guest ||
      participant.participantKind === 'guest' ||
      state.waiting[participant.userId] ||
      !connected.has(participant.userId)
    )
      return { state, body: { delivered: false } };
    return {
      state,
      body: { delivered: true },
      directMessages: [
        {
          userId: participant.userId,
          message: { type: 'mira.voice.spoken-missed', turnId: command.turnId },
        },
      ],
    };
  }
  if (command.action === 'spoken-answer') {
    if (token.scopes.includes('meet:private-mira'))
      return fail(403, 'permission_denied');
    if (!proactiveEnabled) return { state, body: { accepted: false } };
    if (now >= transcriptExpiresAt)
      return { state, body: { accepted: false, notify: true } };
    return postSpokenMiraAnswer(
      state,
      current,
      roomVoiceSources(state, token, current, connected),
      token.meetingId,
      transcriptUsers,
      now,
      command.answer
    );
  }
  if (command.action === 'sync') {
    return {
      state:
        current.startDeadline === undefined
          ? state
          : { ...state, miraVoice: { ...current, startDeadline: undefined } },
      body: {
        voice: { ...roomMiraVoiceView(current), sourceHearing: true },
        sources: roomVoiceSources(state, token, current, connected).map(
          (source) => {
            const { accountId, sessionId, trackName } = source;
            const spokenFence =
              proactiveEnabled &&
              !token.scopes.includes('meet:private-mira') &&
              now < transcriptExpiresAt
                ? spokenMiraFence(
                    state,
                    current,
                    source,
                    token.meetingId,
                    transcriptUsers,
                    now
                  )
                : undefined;
            return {
              sessionId,
              trackName,
              ...(command.includeAccount ? { accountId } : {}),
              ...(spokenFence ? { spokenFence } : {}),
            };
          }
        ),
      },
    };
  }
  if (command.action === 'source-slots') {
    return withVoice({
      ...current,
      sourceSlots: {
        revision: (current.sourceSlots?.revision ?? 0) + 1,
        slots: command.slots,
        atCapacity: command.atCapacity,
      },
    });
  }
  if (command.action === 'track') {
    if (current.publication) return fail(409, 'MIRA_ROOM_VOICE_ACTIVE');
    const publication = {
      sessionId: command.publisherId,
      trackName: command.trackName,
      kind: 'audio',
      userId: MEET_ASSISTANT_USER_ID,
    };
    const result = withVoice({ ...current, publication }, [
      {
        type: 'track.published',
        sessionId: publication.sessionId,
        userId: publication.userId,
        tracks: [publication],
      },
    ]);
    return {
      ...result,
      state: {
        ...result.state,
        tracks: { ...state.tracks, [meetTrackKey(publication)]: publication },
      },
    };
  }
  if (command.action === 'activity') {
    if (current.muted)
      return { state, body: { voice: roomMiraVoiceView(current) } };
    const phase: RoomMiraVoicePhase =
      command.phase ?? (command.speaking ? 'speaking' : 'listening');
    if (
      command.source ||
      phase === 'hearing-you' ||
      (command.inputLevel ?? 0) > 0
    ) {
      const shared = roomMiraVoiceView(current);
      const result: RoomServiceResult = { state, body: { voice: shared } };
      // Older Workers cannot safely attribute a microphone. Hearing is
      // requester-only and never writes a shared phase or level.
      if (
        (phase !== 'hearing-you' && phase !== 'listening') ||
        !command.source ||
        command.speaking ||
        token.scopes.includes('meet:private-mira')
      )
        return result;
      const speaker = roomVoiceSources(state, token, current, connected).find(
        ({ sessionId, trackName }) =>
          `${sessionId}/${trackName}` === command.source &&
          current.sourceSlots?.slots.some(
            (slot) =>
              slot.sessionId === sessionId && slot.trackName === trackName
          )
      );
      if (!speaker) return result;
      return {
        ...result,
        directMessages: [
          {
            userId: speaker.userId,
            message: {
              type: 'mira.voice',
              voice:
                phase === 'hearing-you'
                  ? {
                      ...shared,
                      speaking: false,
                      phase,
                      inputLevel: command.inputLevel,
                      hearingSelf: true,
                    }
                  : shared,
            },
          },
        ],
      };
    }
    return withVoice(
      {
        ...current,
        speaking: command.speaking,
        phase,
        ...(command.inputLevel !== undefined || current.inputLevel !== undefined
          ? { inputLevel: 0 }
          : {}),
      },
      command.caption
        ? [
            {
              type: 'mira.voice.caption',
              sessionId: current.id,
              text: command.caption,
            },
          ]
        : []
    );
  }
  return fail(409, 'MIRA_ROOM_VOICE_ENDED');
}
