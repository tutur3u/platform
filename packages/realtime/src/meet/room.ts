import { dropExpiredBoardKeys, epochSeconds } from './room-board-presence';
import { queueRoomPublicationCleanup } from './room-cleanup';
import { isMeetExternalParticipant } from './room-display-name';
import {
  type AttendanceInterval,
  closeAttendanceInterval,
} from './attendance-ledger';
import type { ClassTimer } from './class-timer';
import { type MeetClassFeatures, meetClassFeatures } from './class-features';
import {
  canMeetRealtimeManageParticipants,
  isMeetPrivateToolFrame,
  meetNonClassMedia,
  receivesMeetManagerMessage,
  receivesMeetToolFrame,
} from './permissions';
import { meetRoomAdminFlag, withMeetRoomAdmin } from './room-admins';
import type { ChatAttachmentLedger } from './room-attachments';
import type { RoomBudget } from './room-budget';
import type { RoomFormsState } from './room-forms';
import { hasMeetMediaContextConflict } from './room-media-role';
import type { MeetApprovedParticipant, MeetRoomSettings } from './room-options';
import { createLiveQaBroadcastWindow } from './live-qa-broadcast';
import { outcome } from './room-outcome';
import { reactionLimitsAfterLeave } from './room-reactions';
import {
  failActiveRecording,
  type RoomRecording,
  recordingMessage,
} from './room-recording';
import {
  type MeetSameRoomAudioGroup,
  removeParticipantFromSameRoomGroups,
  sameRoomAudioStateMessage,
} from './room-same-room-audio';
import {
  type MeetSameRoomAudioTelemetryState,
  recordSameRoomGroupLeave,
} from './room-same-room-telemetry';
import type { RoomAttachment } from './room-service';
import type { RoomUsage } from './room-usage';
import type { TranscriptionRoomState } from './transcription';
import {
  isMeetViewerScopedFrame,
  type MeetAccountAlias,
  meetFrameForViewer,
} from './room-viewer-identity';

export { meetTrackKey } from './room-tracks';

import type {
  MeetRealtimeClientMessage,
  MeetRealtimeRoomTrack,
  MeetRealtimeServerMessage,
  MeetRealtimeSfuClientMessage,
} from './messages';
import {
  type MeetRealtimePresence,
  type MeetRealtimeRecordingState,
  type MeetRealtimeStageState,
  type MeetRealtimeStreamState,
  type MeetRealtimeTokenPayload,
  type MeetRealtimeWaitingParticipant,
  meetRealtimeStageStateSchema,
} from './primitives';

export { MEET_PRESENCE_TTL_MS, pruneMeetPresence } from './room-presence-prune';
// Historical boundary retained for regression tests; open sockets no longer expire.
export const MEET_CONNECTED_PRESENCE_TTL_MS = 10 * 60_000;

type MeetEventAdmissionAudit = {
  action: 'event_enabled' | 'event_disabled' | 'admit_all_waiting';
  roomId: string;
  meetingId: string;
  wsId: string;
  actorId: string;
  at: string;
  expiresAt: number;
  admitted?: number;
};

export interface MeetRoomSnapshot
  extends TranscriptionRoomState, RoomFormsState {
  miraAttendee?: import('./room-mira-attendee').MiraAttendeeState;
  miraVoice?: import('./room-mira-voice').RoomMiraVoiceState;
  quizArena?: import('./room-quiz-arena-schema').RoomQuizArenaState;
  lifecycle?: import('./room-lifecycle').MeetRoomLifecycle;
  liveAssistant?: import('./room-live').RoomLiveState;
  budget?: RoomBudget;
  eventRoom?: {
    roomId: string;
    checkedUntil: number;
    expiresAt?: number;
    renewalFailures?: number;
    stopped?: true;
    resumeAfterPolicyCheck?: true;
  };
  attachments?: Record<string, RoomAttachment>;
  /** Chat-file reservations: meeting bytes and each actor's hourly file times. */
  chatFiles?: ChatAttachmentLedger;
  usage?: RoomUsage;
  mediaQuality?: import('./room-media-quality').RoomMediaQuality;
  approved?: Record<string, MeetApprovedParticipant>;
  /** Room admins the meeting creator assigned, by account (else device) id. */
  roomAdmins?: string[];
  settings?: MeetRoomSettings;
  /** Presets a host changed in this room; workspace defaults skip them. */
  settingsOverrides?: import('./room-defaults-schema').MeetWorkspaceRoomDefaultKey[];
  /** The workspace defaults revision this room applied, and the presets it set. */
  settingsDefaults?: import('./room-workspace-defaults').MeetRoomDefaultsState;
  /** Only waiting-room decisions can use proof from an early-closed event. */
  earlyClosedEventExpiresAt?: number;
  eventActivationAudit?: MeetEventAdmissionAudit[];
  eventAdmissionAudit?: MeetEventAdmissionAudit[];
  ended?: boolean;
  /** Reaction actor (`reactionActor`) -> last accepted reaction (epoch ms). */
  lastReactionAt?: Record<string, number>;
  /** Sender user id -> last accepted Follow/Summon request (epoch ms). */
  lastNavigationAt?: Record<string, number>;
  /** Sender user id -> last relayed follow stop (epoch ms). */
  lastNavigationStopAt?: Record<string, number>;
  /** Room-owned live activities, sent as `room.activities`. */
  roomActivities?: import('./room-activities-schema').MeetLiveRoomActivity[];
  /** Live activities are on for this room (switch and allowlist). */
  roomActivitiesEnabled?: true;
  /** Sender user id -> last live activity change and invite (epoch ms). */
  roomActivityPace?: Record<string, { change?: number; invite?: number }>;
  /** Start grants by activity id; cleared when the call ends. */
  activityStartGrant?: import('./room-activities-schema').MeetLiveActivityStartGrants;
  /** Opt-in same-room audio groups (behind MEET_SAME_ROOM_AUDIO_ENABLED). */
  sameRoomAudioGroups?: MeetSameRoomAudioGroup[];
  /** Sender user id -> last accepted same-room audio command (epoch ms). */
  lastSameRoomAudioAt?: Record<string, number>;
  /** Privacy-safe, bounded same-room trial telemetry counters (zero PII). */
  sameRoomAudioTelemetry?: MeetSameRoomAudioTelemetryState;
  /** Sender user id -> last accepted same-room telemetry report (epoch ms). */
  lastSameRoomTelemetryAt?: Record<string, number>;
  retiredTracks?: Record<string, true>;
  retiredSessions?: Record<string, true>;
  presence: Record<string, MeetRealtimePresence>;
  workspaceMembers?: import('./room-workspace-members').RoomWorkspaceMembers;
  presenceSeq?: number;
  deniedAutoAdmission?: string[];
  /** When each listed account was last removed or denied. */
  deniedAt?: Record<string, number>;
  /** Stable guest account id -> removal ban expires at (epoch ms). */
  removedGuests?: Record<string, number>;
  recordings?: RoomRecording[];
  chat?: Extract<MeetRealtimeServerMessage, { type: 'chat.message' }>[];
  chatHistory?: import('./room-chat-history').RoomChatHistory;
  recording: {
    ownerDeviceId?: string;
    sessionId: string | null;
    state: MeetRealtimeRecordingState;
  };
  stage: MeetRealtimeStageState;
  streamState: MeetRealtimeStreamState;
  tracks: Record<string, MeetRealtimeRoomTrack>;
  waiting: Record<string, MeetRealtimeWaitingParticipant>;
  classTimer?: ClassTimer | null;
  attendance?: AttendanceInterval[];
  attendanceEpoch?: number;
  /** Durable room id so a cold alarm can still publish the attendance directory. */
  roomName?: string;
  attendanceIndex?: import('./attendance-directory').AttendanceIndexState;
  endedAt?: string;
  /** Notes sources that held a current Mira on when the room ended. */
  miraNotesConsent?: import('./room-mira-notes-consent').MiraNotesConsentSnapshot;
  serviceLimits?: Record<string, { resetAt: number; count: number }>;
}

export type MeetSfuIntent = {
  message: MeetRealtimeSfuClientMessage;
  requestId?: string;
};

export interface MeetRoomOutcome {
  broadcast: MeetRealtimeServerMessage[];
  direct: Array<{ message: MeetRealtimeServerMessage; userId: string }>;
  disconnect: string[];
  reply: MeetRealtimeServerMessage[];
  toManagers: MeetRealtimeServerMessage[];
  sfu: MeetSfuIntent | null;
  state: MeetRoomSnapshot;
}

export interface MeetRoomCommand {
  message: MeetRealtimeClientMessage;
  now: string;
  token: MeetRealtimeTokenPayload;
  /**
   * Whether the room's workspace may use Meet AI (allowlist, resolved by the
   * runtime). Absent means not eligible, so enabling note sharing is denied.
   */
  notesEligible?: boolean;
  requireAdmission?: boolean;
  canCloseSubscriptions?: () => boolean;
  /** Absent uses the process environment. An omitted switch stays off. */
  classFeatures?: MeetClassFeatures;
  /**
   * Verifies a `presence.update` board claim for this sender, returning its
   * key and expiry or `null`. The room calls it only for an update it
   * applies, so updates over the rate limit cost no signature check.
   */
  boardClaim?: () => { key: string; exp: number } | null;
}

export function createMeetRoomSnapshot(): MeetRoomSnapshot {
  return {
    approved: {},
    settings: { shareNotes: false },
    settingsOverrides: [],
    ended: false,
    presence: {},
    recording: { sessionId: null, state: 'idle' },
    stage: meetRealtimeStageStateSchema.parse({}),
    streamState: 'idle',
    tracks: {},
    waiting: {},
  };
}

export function getMeetDisplayName(token: MeetRealtimeTokenPayload) {
  return token.displayName || (token.role === 'host' ? 'Host' : 'Participant');
}

export { isMeetExternalParticipant };

export function createMeetPresence(
  token: MeetRealtimeTokenPayload,
  now: string,
  media?: Partial<MeetRealtimePresence['media']>
): MeetRealtimePresence {
  return {
    ...(canMeetRealtimeManageParticipants(token) && token.role !== 'host'
      ? { canManageParticipants: true }
      : {}),
    ...meetRoomAdminFlag(token),
    ...(token.participantKind === 'guest'
      ? { participantKind: 'guest' as const }
      : {}),
    ...(token.guest ? { guest: true as const } : {}),
    ...(isMeetExternalParticipant(token) ? { external: true as const } : {}),
    accountId: token.accountId,
    avatarUrl: token.avatarUrl,
    displayName: getMeetDisplayName(token),
    joinedAt: now,
    lastSeenAt: now,
    media: {
      audioEnabled: false,
      screenEnabled: false,
      videoEnabled: token.limits.video.defaultCameraEnabled,
      ...media,
    },
    nonClassMedia: meetNonClassMedia(token),
    role: token.role,
    userId: token.userId,
  };
}

/** A full presence snapshot, without board keys whose claims have lapsed. */
export function meetPresenceMessage(
  state: MeetRoomSnapshot,
  roomId: string,
  seq?: number
): MeetRealtimeServerMessage {
  return {
    presence: Object.values(
      dropExpiredBoardKeys(state.presence, epochSeconds())
    ),
    roomId,
    type: 'presence',
    ...(seq === undefined ? {} : { seq }),
  };
}

export function meetAdmissionPendingMessage(
  state: MeetRoomSnapshot
): MeetRealtimeServerMessage {
  return {
    participants: Object.values(state.waiting),
    type: 'admission.pending',
  };
}

export { admitOrHold } from './room-admission';

export function releaseParticipant(
  state: MeetRoomSnapshot,
  userId: string,
  roomId: string,
  now: string | MeetClassFeatures = new Date().toISOString(),
  featureOverride?: MeetClassFeatures
): MeetRoomOutcome {
  const features =
    typeof now === 'string' ? (featureOverride ?? meetClassFeatures()) : now;
  const leftAt = typeof now === 'string' ? now : new Date().toISOString();
  const presence = { ...state.presence };
  const waiting = { ...state.waiting };
  const lastReactionAt = reactionLimitsAfterLeave(
    state.lastReactionAt,
    state.presence,
    userId,
    leftAt
  );
  const lastNavigationAt = { ...state.lastNavigationAt };
  delete lastNavigationAt[userId];
  const lastNavigationStopAt = { ...state.lastNavigationStopAt };
  delete lastNavigationStopAt[userId];
  const lastSameRoomAudioAt = { ...state.lastSameRoomAudioAt };
  delete lastSameRoomAudioAt[userId];
  const lastSameRoomTelemetryAt = { ...state.lastSameRoomTelemetryAt };
  delete lastSameRoomTelemetryAt[userId];
  delete presence[userId];
  delete waiting[userId];
  const sameRoomRemoval = removeParticipantFromSameRoomGroups(
    state.sameRoomAudioGroups,
    userId,
    presence
  );
  const sameRoomAudioTelemetry =
    features.sameRoomAudio && sameRoomRemoval.changed
      ? recordSameRoomGroupLeave(state.sameRoomAudioTelemetry, {
          leftCount: sameRoomRemoval.leftCount,
          failoverCount: sameRoomRemoval.failoverCount,
          now: leftAt,
        })
      : state.sameRoomAudioTelemetry;

  const tracks = Object.fromEntries(
    Object.entries(state.tracks).filter(([, track]) => track.userId !== userId)
  );
  const attendance = features.attendance
    ? closeAttendanceInterval(state.attendance, userId, leftAt)
    : state.attendance;
  const next: MeetRoomSnapshot = {
    ...(state.recording.ownerDeviceId === userId
      ? failActiveRecording(state)
      : state),
    ...(attendance === state.attendance ? {} : { attendance }),
    lastReactionAt,
    ...(state.lastNavigationAt ? { lastNavigationAt } : {}),
    ...(state.lastNavigationStopAt ? { lastNavigationStopAt } : {}),
    ...(state.lastSameRoomAudioAt ? { lastSameRoomAudioAt } : {}),
    ...(state.lastSameRoomTelemetryAt ? { lastSameRoomTelemetryAt } : {}),
    ...(sameRoomRemoval.changed
      ? { sameRoomAudioGroups: sameRoomRemoval.groups }
      : {}),
    ...(sameRoomAudioTelemetry !== state.sameRoomAudioTelemetry
      ? { sameRoomAudioTelemetry }
      : {}),
    retiredSessions: Object.fromEntries(
      Object.entries(state.retiredSessions ?? {}).filter(
        ([key]) => !key.startsWith(`${encodeURIComponent(userId)}:`)
      )
    ),
    retiredTracks: Object.fromEntries(
      Object.entries(state.retiredTracks ?? {}).filter(
        ([key]) => !key.startsWith(`${encodeURIComponent(userId)}:`)
      )
    ),
    presence,
    stage: {
      ...state.stage,
      activeSpeakerIds: state.stage.activeSpeakerIds.filter(
        (id) => id !== userId
      ),
      raisedHandUserIds: state.stage.raisedHandUserIds.filter(
        (id) => id !== userId
      ),
    },
    tracks,
    waiting,
  };

  const closed = Object.values(state.tracks).filter(
    (track) => track.userId === userId
  );
  return outcome(queueRoomPublicationCleanup(next, closed), {
    broadcast: [
      ...[...new Set(closed.map((track) => track.sessionId))].map(
        (sessionId) => ({
          type: 'track.closed' as const,
          userId,
          sessionId,
          tracks: closed.filter((track) => track.sessionId === sessionId),
        })
      ),
      meetPresenceMessage(next, roomId),
      recordingMessage(next),
      { stage: next.stage, type: 'stage' },
      ...(features.sameRoomAudio && sameRoomRemoval.changed
        ? [sameRoomAudioStateMessage(sameRoomRemoval.groups)]
        : []),
    ],
    toManagers: [meetAdmissionPendingMessage(next)],
  });
}

export { applyMeetRoomCommand } from './room-commands';

export function remoteMeetTracks(state: MeetRoomSnapshot, userId: string) {
  return Object.values(state.tracks).filter((track) => track.userId !== userId);
}

function frameNamesAccount(
  message: MeetRealtimeServerMessage,
  accountId: string
) {
  if (message.type === 'presence')
    return message.presence.some((p) => p.accountId === accountId);
  if (message.type === 'presence.delta')
    return message.upserted.some((p) => p.accountId === accountId);
  if (message.type === 'assistant.live') return message.ownerId === accountId;
  if (message.type === 'qa.host')
    return message.snapshot.questions.some((q) =>
      q.upvotes.includes(accountId)
    );
  return message.type === 'chat.message' && message.accountId === accountId;
}

export type MeetRoomSocketAttachment = {
  token: MeetRealtimeTokenPayload;
  presenceSeq?: number;
  consentConnectedAt?: number;
  supportsPresenceDelta?: boolean;
  sessions?: Record<string, string[]>;
};
type MeetRoomSocket = {
  readyState: number;
  send: (message: string) => void;
  close: (code: number, reason: string) => void;
  deserializeAttachment: () => unknown;
  serializeAttachment: (value: MeetRoomSocketAttachment) => void;
};

/** Use one serialized frame for room broadcasts and filter by live admission. */
export function createMeetRoomSocketDelivery<Socket extends MeetRoomSocket>({
  sockets,
  read,
  fullPresence,
  announcements,
  accountAlias,
  allowSameRoomAudio,
}: {
  sockets: () => Socket[];
  read: () => MeetRoomSnapshot;
  fullPresence: (roomId: string) => MeetRealtimeServerMessage;
  announcements: () => MeetRealtimeServerMessage[];
  /** Opaque per-room account ids for viewers outside the workspace. */
  accountAlias?: MeetAccountAlias;
  /** Filters same-room audio group state frames to eligible sockets. */
  allowSameRoomAudio?: (token: MeetRealtimeTokenPayload) => boolean;
}) {
  const attachmentOf = (socket: Socket) =>
    socket.deserializeAttachment() as MeetRoomSocketAttachment | null;
  const tokenOf = (socket: Socket) => {
    const token = attachmentOf(socket)?.token;
    if (!token || hasMeetMediaContextConflict(read(), token)) return null;
    return withMeetRoomAdmin(read(), token);
  };
  // Outside viewers absent from a frame share one projected wire per frame.
  const viewerWires = new WeakMap<
    MeetRealtimeServerMessage,
    Map<string, string>
  >();
  function viewerWire(
    message: MeetRealtimeServerMessage,
    viewed: MeetRealtimeServerMessage,
    viewer: { accountId?: string; roomId: string }
  ) {
    const own = viewer.accountId ?? '';
    const key = `${viewer.roomId}\n${own && frameNamesAccount(message, own) ? own : ''}`;
    let wires = viewerWires.get(message);
    if (!wires) viewerWires.set(message, (wires = new Map()));
    let wire = wires.get(key);
    if (wire === undefined) {
      wire = JSON.stringify(viewed);
      wires.set(key, wire);
    }
    return wire;
  }
  function sendTo(
    socket: Socket,
    message: MeetRealtimeServerMessage,
    shared?: string
  ) {
    let wire = shared;
    // Private activity views and the board need someone admitted right now.
    if (isMeetPrivateToolFrame(message)) {
      const recipient = tokenOf(socket);
      if (!recipient || !receivesMeetToolFrame(read(), recipient, message))
        return;
    }
    if (message.type === 'sameRoomAudio.state' && allowSameRoomAudio) {
      const recipient = tokenOf(socket);
      if (!recipient || !allowSameRoomAudio(recipient)) return;
    }
    // Viewers outside the workspace never receive other people's account ids.
    if (isMeetViewerScopedFrame(message)) {
      const viewer = tokenOf(socket);
      if (!viewer) return;
      const viewed = meetFrameForViewer(message, viewer, accountAlias);
      if (viewed !== message) wire = viewerWire(message, viewed, viewer);
    }
    try {
      socket.send(wire ?? JSON.stringify(message));
      if (
        (message.type === 'presence' || message.type === 'presence.delta') &&
        message.seq !== undefined
      ) {
        const attachment = attachmentOf(socket);
        if (attachment && typeof socket.serializeAttachment === 'function')
          socket.serializeAttachment({
            ...attachment,
            presenceSeq: message.seq,
          });
      }
      if (
        message.type === 'admission.approved' ||
        (message.type === 'admission.result' && message.admitted) ||
        (message.type === 'ready' && message.admission === 'admitted')
      )
        // Through sendTo, so tool filtering and viewer projection still apply.
        for (const active of announcements()) sendTo(socket, active);
    } catch {
      // A closing socket is not an error worth surfacing to the room.
    }
  }

  function sendToSocket(socket: Socket, replies: MeetRealtimeServerMessage[]) {
    for (const reply of replies) sendTo(socket, reply);
  }

  const liveQaWindow = createLiveQaBroadcastWindow((messages) =>
    broadcastNow(messages)
  );
  function broadcast(messages: MeetRealtimeServerMessage[]) {
    broadcastNow(liveQaWindow.hold(messages));
  }

  function broadcastNow(messages: MeetRealtimeServerMessage[]) {
    messages = messages.filter((message) => message.type !== 'presence');
    if (!messages.length) return;
    const frames = messages.map((message) => ({
      message,
      wire: JSON.stringify(message),
    }));
    let legacyPresence: MeetRealtimeServerMessage | undefined;
    let legacyWire: string | undefined;
    for (const socket of sockets()) {
      const token = tokenOf(socket);
      const admitted = token && read().presence[token.userId];
      for (const { message, wire } of frames) {
        if (
          message.type !== 'room.ended' &&
          !(
            message.type === 'participant.removed' &&
            message.userId === token?.userId
          ) &&
          !admitted
        )
          continue;
        if (message.type === 'presence.delta') {
          const attachment = attachmentOf(socket);
          if (
            !attachment?.supportsPresenceDelta ||
            attachment.presenceSeq === undefined
          ) {
            legacyPresence ??= fullPresence(message.roomId);
            legacyWire ??= JSON.stringify(legacyPresence);
            sendTo(socket, legacyPresence, legacyWire);
            continue;
          }
        }
        sendTo(socket, message, wire);
      }
    }
  }

  // One change sends the same host view to every host; serialize it once.
  const hostViewWires = new WeakMap<MeetRealtimeServerMessage, string>();
  function sharedWire(message: MeetRealtimeServerMessage) {
    if (message.type !== 'qa.host') return undefined;
    let wire = hostViewWires.get(message);
    if (wire === undefined) {
      wire = JSON.stringify(message);
      hostViewWires.set(message, wire);
    }
    return wire;
  }

  function sendToUser(userId: string, messages: MeetRealtimeServerMessage[]) {
    if (!messages.length) return;
    for (const socket of sockets()) {
      if (tokenOf(socket)?.userId !== userId) continue;
      for (const message of messages) {
        sendTo(socket, message, sharedWire(message));
        const token = tokenOf(socket);
        if (message.type === 'admission.result' && message.admitted && token)
          sendTo(socket, fullPresence(token.roomId));
      }
    }
  }

  function sendToManagers(messages: MeetRealtimeServerMessage[]) {
    if (!messages.length) return;
    const state = read();
    if (state.ended) return;
    for (const socket of sockets()) {
      const token = tokenOf(socket);
      if (
        !token ||
        !state.presence[token.userId] ||
        state.waiting[token.userId]
      )
        continue;
      for (const message of messages)
        if (receivesMeetManagerMessage(token, message)) sendTo(socket, message);
    }
  }

  function disconnect(userIds: string[]) {
    if (!userIds.length) return;
    const targets = new Set(userIds);
    for (const socket of sockets()) {
      const token = tokenOf(socket);
      if (token && targets.has(token.userId))
        socket.close(4403, 'removed_from_room');
    }
  }

  function notifyJoin(
    socket: Socket,
    result: MeetRoomOutcome,
    emit: typeof broadcast
  ) {
    sendToSocket(socket, result.reply);
    emit(result.broadcast);
    sendToManagers(result.toManagers);
  }

  function sendJoinSnapshot(socket: Socket, token: MeetRealtimeTokenPayload) {
    const state = read();
    if (state.ended || !state.presence[token.userId]) return;

    // A newly admitted participant needs the tracks published before they arrived.
    sendTo(socket, fullPresence(token.roomId));
    for (const track of remoteMeetTracks(state, token.userId)) {
      sendTo(socket, {
        sessionId: track.sessionId,
        tracks: [track],
        type: 'track.published',
        userId: track.userId,
      });
    }
  }

  function connectedUsers(excluded?: Socket) {
    const users = new Set<string>();
    for (const socket of sockets()) {
      if (socket === excluded || socket.readyState !== WebSocket.OPEN) continue;
      const token = tokenOf(socket);
      if (token) users.add(token.userId);
    }
    return users;
  }

  function resyncRestoredSockets() {
    const state = read();
    if (state.presenceSeq === undefined) return;
    for (const socket of sockets()) {
      const attachment = attachmentOf(socket);
      if (
        attachment &&
        attachment.presenceSeq !== state.presenceSeq &&
        state.presence[attachment.token.userId] &&
        tokenOf(socket)
      )
        sendTo(socket, fullPresence(attachment.token.roomId));
    }
  }
  return {
    notifyJoin,
    sendJoinSnapshot,
    sendToSocket,
    connectedUsers,
    resyncRestoredSockets,
    attachmentOf,
    tokenOf,
    sendTo,
    broadcast,
    sendToUser,
    sendToManagers,
    disconnect,
  };
}
