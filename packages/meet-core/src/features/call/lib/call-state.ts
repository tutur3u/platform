import type {
  MeetApprovedParticipant,
  MeetMediaState,
  MeetReaction,
  MeetRealtimePresence,
  MeetRealtimeRecordingState,
  MeetRealtimeRole,
  MeetRealtimeRoomTrack,
  MeetRealtimeServerMessage,
  MeetRealtimeStageState,
  MeetRealtimeWaitingParticipant,
  MeetRoomSettings,
  MeetSameRoomAudioGroup,
  MeetStreamEntitlement,
  RoomMiraVoiceEndReason,
  RoomMiraVoicePhase,
  ClassTimer,
} from '@tuturuuu/realtime/meet';
import {
  applyPresenceDelta,
  clampMeetMedia,
  isSingleEmoji,
  isMeetMediaLocked,
  isMeetRoomAdmin,
  meetClassRole,
  retainRoomChat,
} from '@tuturuuu/realtime/meet';

export type CallAdmission = 'connecting' | 'waiting' | 'admitted' | 'denied';

/**
 * Where a call is in its life, derived from the room state and whether this
 * device has joined. `ended` is the room closing for everyone; leaving locally
 * is a UI concern and does not change the lifecycle.
 */
export type CallLifecycle =
  | 'preparing'
  | 'joining'
  | 'live'
  | 'ended'
  | 'error';

export interface CallChatMessage {
  retained?: boolean;
  replayed?: boolean;
  clientMessageId?: string;
  accountId?: string;
  avatarUrl?: string;
  assistant?: boolean;
  attachmentIds?: string[];
  body: string;
  createdAt: string;
  displayName: string;
  /** Author identity markers set by the room. Labelling only. */
  guest?: true;
  external?: true;
  id: string;
  /** A room Mira system line, shown in the viewer's locale. */
  notice?: { kind: 'mira.on' | 'mira.off'; by?: string; revision?: number };
  /** The chat line this Mira answer replies to. */
  replyToMessageId?: string;
  /** Mira answered an unmentioned question on her own. */
  proactive?: true;
  userId: string;
}

/** A Follow or Summon request the room delivered to this person. */
export type MeetNavigationEvent = Extract<
  MeetRealtimeServerMessage,
  { type: 'navigation' }
> & { id: string };

export function navigationEventId(
  message: Pick<MeetNavigationEvent, 'createdAt' | 'from' | 'mode'>
) {
  return `${message.createdAt}:${message.from}:${message.mode}`;
}

export type { RoomMiraVoicePhase };

/** Mira speaking in the room as a voice participant, as the room reports it. */
export type CallMiraVoice = {
  id: string;
  expiresAt: number;
  mode: 'addressed' | 'proactive';
  muted: boolean;
  speaking: boolean;
  phase?: RoomMiraVoicePhase;
  inputLevel?: number;
  hearingSelf?: true;
  consentedCount?: number;
  slotRevision?: number;
};

export interface CallState {
  liveAssistant?: { sessionId: string; ownerId: string };
  /** Mira's room voice; null when she is not speaking in the room. */
  miraVoice?: CallMiraVoice | null;
  /** The latest few captions of Mira's room voice, oldest first. */
  miraVoiceCaptions?: { sessionId: string; text: string; at: number }[];
  /** Why Mira's room voice last ended, when participants should be told. */
  miraVoiceEnd?: { reason: RoomMiraVoiceEndReason; at: number };
  miraSpokenMissedId?: string;
  title?: string;
  roomExpiresAt?: string;
  maxParticipants?: number;
  classViewersAvailable?: boolean;
  eventHost?: true;
  /** Media protocol features the room server advertised on join. */
  mediaCapabilities?: readonly string[];
  /** Signed stream ceilings for this participant's plan. */
  streamLimits?: MeetStreamEntitlement;
  ended: boolean;
  canManageParticipants?: boolean;
  recentSpeakerIds?: string[];
  presenceSeq?: number | null;
  presenceNeedsResync?: boolean;
  roomId?: string;
  eventRejoinRequired?: true;
  bulkAdmission?: { admitted: number; denied: number; remaining: number };
  settings: MeetRoomSettings;
  /** Settings features the room announced; older rooms announce none. */
  settingsFeatures?: readonly string[];
  /**
   * Milliseconds to add to this device's clock to read the room's clock,
   * measured when the room's settings arrived.
   */
  settingsClockSkew?: number;
  approved: MeetApprovedParticipant[];
  /** Built-in reactions carry `reaction`; custom ones carry one `emoji`. */
  reactions: Array<
    | { reaction: MeetReaction; userId: string; createdAt: string }
    | { emoji: string; userId: string; createdAt: string }
  >;
  /** Follow and Summon requests addressed to this person, newest last. */
  navigation: MeetNavigationEvent[];
  admission: CallAdmission;
  admissionReason?: 'denied' | 'removed';
  chat: CallChatMessage[];
  /** Set when the room rejects something, cleared on the next success. */
  error: string | null;
  participants: Record<string, MeetRealtimePresence>;
  recording: {
    ownerDeviceId?: string;
    sessionId: string | null;
    state: MeetRealtimeRecordingState;
  };
  remoteTracks: Record<string, MeetRealtimeRoomTrack>;
  role: MeetRealtimeRole | null;
  classRole: 'host' | 'cohost' | 'participant';
  classAttendanceEnabled: boolean;
  classTimerEnabled: boolean;
  classTimer: ClassTimer | null;
  /** The room's clock skew, measured when the timer state arrived. */
  classTimerClockSkew?: number;
  sameRoomAudioEnabled: boolean;
  sameRoomAudioGroups: MeetSameRoomAudioGroup[];
  selfUserId: string | null;
  stage: MeetRealtimeStageState;
  waiting: MeetRealtimeWaitingParticipant[];
}

export const INITIAL_CALL_STATE: CallState = {
  ended: false,
  settings: { shareNotes: false },
  approved: [],
  reactions: [],
  navigation: [],
  admission: 'connecting',
  chat: [],
  error: null,
  participants: {},
  recording: { sessionId: null, state: 'idle' },
  remoteTracks: {},
  role: null,
  classRole: 'participant',
  classAttendanceEnabled: false,
  classTimerEnabled: false,
  classTimer: null,
  sameRoomAudioEnabled: false,
  sameRoomAudioGroups: [],
  selfUserId: null,
  stage: {
    activeSpeakerIds: [],
    hostUserId: null,
    locked: false,
    raisedHandUserIds: [],
  },
  waiting: [],
};

export function remoteTrackKey(track: MeetRealtimeRoomTrack) {
  return `${encodeURIComponent(track.sessionId)}:${encodeURIComponent(track.trackName ?? track.mid ?? track.userId)}`;
}

/**
 * Folds a server message into the state the call UI renders. Pure so the whole
 * room lifecycle can be exercised without a socket, a peer connection or a
 * browser.
 */
/**
 * Milliseconds between the room's `serverNow` and this device's clock at
 * `receivedAt`, the moment the message arrived. Measuring at arrival (not
 * when a consumer first renders) keeps late-mounted views on the same clock.
 */
function clockSkew(
  serverNow: string | null | undefined,
  receivedAt: number | undefined
) {
  const server = serverNow ? Date.parse(serverNow) : Number.NaN;
  return receivedAt !== undefined && Number.isFinite(server)
    ? server - receivedAt
    : undefined;
}

/** `receivedAt` is this device's clock when the message arrived. */
export function reduceCallState(
  state: CallState,
  message: MeetRealtimeServerMessage,
  receivedAt?: number
): CallState {
  switch (message.type) {
    case 'assistant.live':
      return {
        ...state,
        liveAssistant: message.active
          ? { sessionId: message.sessionId, ownerId: message.ownerId }
          : undefined,
      };
    case 'room.title.changed':
      return { ...state, title: message.title };
    case 'room.ended':
      return {
        ...state,
        ended: true,
        navigation: [],
        liveAssistant: undefined,
        participants: {},
        remoteTracks: {},
        sameRoomAudioGroups: [],
      };
    case 'room.settings':
      return {
        ...state,
        settings: message.settings,
        settingsFeatures: message.features ?? [],
        settingsClockSkew:
          clockSkew(message.serverNow, receivedAt) ?? state.settingsClockSkew,
      };
    case 'admission.approved':
      return { ...state, approved: message.participants };
    case 'reaction':
      return {
        ...state,
        reactions: [
          ...state.reactions,
          {
            reaction: message.reaction,
            userId: message.userId,
            createdAt: message.createdAt,
          },
        ].slice(-24),
      };
    case 'reaction.emoji':
      // The room checks custom reactions; this check keeps a client safe from
      // a server that does not, or a frame altered on the way.
      if (!isSingleEmoji(message.emoji)) return state;
      return {
        ...state,
        reactions: [
          ...state.reactions,
          {
            emoji: message.emoji,
            userId: message.userId,
            createdAt: message.createdAt,
          },
        ].slice(-24),
      };
    case 'navigation': {
      const event = { ...message, id: navigationEventId(message) };
      if (state.navigation.some((entry) => entry.id === event.id)) return state;
      return {
        ...state,
        navigation: [...state.navigation, event].slice(-12),
      };
    }
    case 'ready':
      return {
        ...state,
        liveAssistant: undefined,
        // The room replays an active voice after ready; anything older is stale.
        miraVoice: null,
        miraVoiceCaptions: [],
        admission: message.admission === 'waiting' ? 'waiting' : 'admitted',
        admissionReason: undefined,
        roomExpiresAt: message.roomExpiresAt,
        maxParticipants: message.limits?.maxParticipants,
        classViewersAvailable: message.classViewersAvailable,
        eventHost: message.eventHost,
        mediaCapabilities: message.mediaCapabilities ?? [],
        streamLimits: message.streamLimits,
        error: null,
        remoteTracks: message.tracks
          ? Object.fromEntries(
              message.tracks
                .filter((track) => track.userId !== message.userId)
                .map((track) => [remoteTrackKey(track), track])
            )
          : message.resumed
            ? state.remoteTracks
            : {},
        role: message.role,
        classRole:
          message.classRole ??
          (message.role === 'host' ? 'host' : 'participant'),
        classAttendanceEnabled: message.classAttendanceEnabled === true,
        classTimerEnabled: message.classTimerEnabled === true,
        classTimer:
          message.admission === 'waiting' ? null : (message.classTimer ?? null),
        classTimerClockSkew:
          message.admission === 'waiting'
            ? undefined
            : (clockSkew(message.serverNow, receivedAt) ??
              state.classTimerClockSkew),
        sameRoomAudioEnabled: message.sameRoomAudioEnabled === true,
        sameRoomAudioGroups:
          message.admission === 'waiting'
            ? []
            : (message.sameRoomAudioGroups ?? []),
        canManageParticipants:
          message.canManageParticipants ?? message.role === 'host',
        roomId: message.roomId,
        presenceSeq: null,
        presenceNeedsResync: false,
        selfUserId: message.userId,
        stage: message.stage,
      };

    case 'stream.limits':
      return { ...state, streamLimits: message.limits };

    case 'presence': {
      if (state.ended || (state.roomId && state.roomId !== message.roomId))
        return state;
      const participants = Object.fromEntries(
        message.presence.map((entry) => [entry.userId, entry])
      );
      const self = participants[state.selfUserId ?? ''];
      return {
        ...state,
        role: self?.role ?? state.role,
        classRole: self ? meetClassRole(self) : state.classRole,
        presenceSeq: message.seq ?? null,
        presenceNeedsResync: false,
        participants,
      };
    }

    case 'presence.delta': {
      if (
        state.admission !== 'admitted' ||
        state.ended ||
        state.roomId !== message.roomId ||
        state.presenceNeedsResync
      )
        return state;
      const result = applyPresenceDelta(
        state.participants,
        state.presenceSeq ?? null,
        message
      );
      const self = result.presence[state.selfUserId ?? ''];
      return {
        ...state,
        role: self?.role ?? state.role,
        classRole: self ? meetClassRole(self) : state.classRole,
        participants: result.presence,
        presenceSeq: result.seq,
        presenceNeedsResync: result.gap,
      };
    }

    case 'participant.renamed': {
      const entry = state.participants[message.userId];
      if (!entry || entry.displayName === message.displayName) return state;
      return {
        ...state,
        participants: {
          ...state.participants,
          [message.userId]: { ...entry, displayName: message.displayName },
        },
      };
    }

    case 'guest.eventRejoinRequired':
      return { ...state, eventRejoinRequired: true };

    case 'admission.bulkResult':
      return {
        ...state,
        bulkAdmission: {
          admitted: message.admitted,
          denied: message.denied,
          remaining: message.remaining,
        },
      };

    case 'mira.voice':
      return {
        ...state,
        miraVoice: message.voice,
        ...(message.voice ? {} : { miraVoiceCaptions: [] }),
        ...(message.endReason
          ? {
              miraVoiceEnd: {
                reason: message.endReason,
                at: receivedAt ?? Date.now(),
              },
            }
          : {}),
      };

    case 'mira.voice.spoken-missed':
      return { ...state, miraSpokenMissedId: message.turnId };

    case 'mira.voice.caption':
      if (state.miraVoice?.id !== message.sessionId) return state;
      return {
        ...state,
        miraVoiceCaptions: [
          ...(state.miraVoiceCaptions ?? []),
          { sessionId: message.sessionId, text: message.text, at: Date.now() },
        ].slice(-3),
      };

    case 'stage':
      return { ...state, stage: message.stage };

    case 'chat.message':
      if (state.chat.some((entry) => entry.id === message.id)) return state;
      return {
        ...state,
        chat: retainRoomChat(
          [
            ...state.chat,
            {
              replayed: message.replayed,
              clientMessageId: message.clientMessageId,
              accountId: message.accountId,
              avatarUrl: message.avatarUrl,
              assistant: message.assistant,
              attachmentIds: message.attachmentIds,
              body: message.body,
              createdAt: message.createdAt,
              displayName: message.displayName,
              ...(message.guest ? { guest: true as const } : {}),
              ...(message.external ? { external: true as const } : {}),
              id: message.id,
              notice: message.notice,
              ...(message.replyToMessageId
                ? { replyToMessageId: message.replyToMessageId }
                : {}),
              ...(message.proactive ? { proactive: true as const } : {}),
              userId: message.userId,
              retained: message.retained,
            },
          ].sort(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
          )
        ),
      };

    case 'admission.pending':
      return { ...state, waiting: message.participants };

    case 'admission.result':
      return {
        ...state,
        admission: message.admitted ? 'admitted' : 'denied',
        admissionReason: message.admitted ? undefined : 'denied',
        roomExpiresAt: message.roomExpiresAt ?? state.roomExpiresAt,
        role: message.role ?? state.role,
        error: message.admitted ? null : state.error,
      };

    case 'sfu.response':
      return message.action === 'sfu.tracks.publish' ||
        message.action === 'sfu.tracks.close'
        ? { ...state, error: null }
        : state;

    case 'track.published': {
      const remoteTracks = { ...state.remoteTracks };
      for (const track of message.tracks) {
        // Our own tracks come back on the broadcast; subscribing to them would
        // loop our audio straight back to us.
        if (track.userId === state.selfUserId) continue;
        // Older room snapshots can still contain an expired publisher session.
        for (const [key, previous] of Object.entries(remoteTracks)) {
          if (
            track.trackName &&
            previous.userId === track.userId &&
            previous.trackName === track.trackName &&
            previous.sessionId !== track.sessionId
          )
            delete remoteTracks[key];
        }
        remoteTracks[remoteTrackKey(track)] = track;
      }
      return { ...state, remoteTracks };
    }

    case 'track.closed': {
      const remoteTracks = { ...state.remoteTracks };
      for (const track of message.tracks) {
        delete remoteTracks[remoteTrackKey(track)];
      }
      return { ...state, remoteTracks };
    }

    case 'participant.roomAdmin':
      if (message.userId !== state.selfUserId || state.role === 'host')
        return state;
      return { ...state, classRole: message.admin ? 'cohost' : 'participant' };

    case 'participant.removed': {
      if (message.userId === state.selfUserId) {
        return { ...state, admission: 'denied', admissionReason: 'removed' };
      }
      const participants = { ...state.participants };
      delete participants[message.userId];
      return {
        ...state,
        participants,
        remoteTracks: Object.fromEntries(
          Object.entries(state.remoteTracks).filter(
            ([, track]) => track.userId !== message.userId
          )
        ),
      };
    }

    case 'recording.state':
      return {
        ...state,
        recording: {
          ownerDeviceId: message.ownerDeviceId,
          sessionId:
            message.state === 'idle' || message.state === 'error'
              ? null
              : (message.recordingSessionId ?? state.recording.sessionId),
          state: message.state,
        },
      };

    case 'classTimer':
      return {
        ...state,
        classTimer: message.timer,
        classTimerClockSkew:
          clockSkew(message.serverNow, receivedAt) ?? state.classTimerClockSkew,
        error: null,
      };
    case 'sameRoomAudio.state':
      return {
        ...state,
        sameRoomAudioGroups: message.groups,
        error: null,
      };
    case 'error':
      return { ...state, error: message.error };

    default:
      return state;
  }
}

/** The single place the lifecycle is derived from the room's flags. */
export function selectCallLifecycle(
  state: Pick<CallState, 'ended' | 'admission'>,
  joined: boolean
): CallLifecycle {
  if (state.ended) return 'ended';
  if (state.admission === 'denied') return 'error';
  if (state.admission === 'waiting') return 'joining';
  if (joined) return 'live';
  return state.admission === 'connecting' ? 'preparing' : 'joining';
}

/** Whether a screen for this lifecycle is still waiting on something. */
export function isCallLifecycleBusy(lifecycle: CallLifecycle): boolean {
  switch (lifecycle) {
    case 'preparing':
    case 'joining':
      return true;
    case 'live':
    case 'ended':
    case 'error':
      return false;
    default: {
      const unreachable: never = lifecycle;
      return unreachable;
    }
  }
}

export function selectSelf(state: CallState) {
  return state.selfUserId
    ? (state.participants[state.selfUserId] ?? null)
    : null;
}

/** Everyone except us, ordered so raised hands surface first. */
export function selectOthers(state: CallState) {
  const raised = new Set(state.stage.raisedHandUserIds);
  return Object.values(state.participants)
    .filter((entry) => entry.userId !== state.selfUserId)
    .sort((a, b) => {
      const handDelta =
        Number(raised.has(b.userId)) - Number(raised.has(a.userId));
      if (handDelta !== 0) return handDelta;
      return a.displayName.localeCompare(b.displayName);
    });
}

/**
 * Whoever the speaker view should focus. Prefers the active speaker, then
 * anyone sharing their screen, then the first other participant.
 */
export function selectFocusedUserId(state: CallState) {
  const [activeSpeaker] = state.stage.activeSpeakerIds.filter(
    (id) => id !== state.selfUserId && state.participants[id]
  );
  if (activeSpeaker) return activeSpeaker;

  const sharing = Object.values(state.participants).find(
    (entry) => entry.media.screenEnabled
  );
  if (sharing) return sharing.userId;

  return selectOthers(state)[0]?.userId ?? state.selfUserId;
}

export function isHandRaised(state: CallState, userId: string) {
  return state.stage.raisedHandUserIds.includes(userId);
}

export function describeMedia(media: MeetMediaState) {
  return {
    isCameraOn: media.videoEnabled,
    isMuted: !media.audioEnabled,
    isSharing: media.screenEnabled,
  };
}

/** Count unread arrivals even after the bounded chat history starts evicting. */
export function countUnreadChatMessages(
  chat: CallChatMessage[],
  lastReadId: string | null
) {
  if (!lastReadId) return chat.filter((entry) => !entry.replayed).length;
  const index = chat.findIndex((message) => message.id === lastReadId);
  return chat
    .slice(index < 0 ? 0 : index + 1)
    .filter((entry) => !entry.replayed).length;
}

function localMediaActor(state: CallState) {
  return {
    userId: state.selfUserId ?? '',
    accountId: state.participants[state.selfUserId ?? '']?.accountId,
    role: state.role ?? 'speaker',
    canManageParticipants: state.canManageParticipants,
    roomAdmin: state.classRole === 'cohost',
  } as const;
}
/** Locks that are on in the room but do not apply to this host or admin. */
export function localMediaLockExemptions(state: CallState) {
  const exempt =
    state.role !== 'viewer' && isMeetRoomAdmin(localMediaActor(state));
  return {
    audio: exempt && !!state.settings?.micsLocked,
    video: exempt && !!state.settings?.camerasLocked,
    screen: exempt && !!state.settings?.screensLocked,
  };
}
export function localMediaLocks(state: CallState) {
  const actor = localMediaActor(state);
  return {
    audio: isMeetMediaLocked(state.settings, actor, 'audio'),
    video: isMeetMediaLocked(state.settings, actor, 'video'),
    screen: isMeetMediaLocked(state.settings, actor, 'screen'),
  };
}
export function clampLocalMedia(state: CallState, media: MeetMediaState) {
  return clampMeetMedia(state.settings, localMediaActor(state), media);
}
