import { meetReactionEmojiSchema } from './reaction-emoji';
import { z } from 'zod';
import {
  liveActivityClientMessages,
  type LiveActivitiesServerMessage,
} from './live-activities-schema';
import { penboardClientMessages, type PenboardServerMessage } from './penboard';
import {
  liveRoomActivityClientMessages,
  type LiveRoomActivitiesServerMessage,
} from './room-activities-schema';
import type { UpskiiLiveProgressMessage } from './upskii-live-schema';
import {
  upskiiPresentationClientMessages,
  type UpskiiPresentationServerMessage,
} from './room-upskii-presentation';
import {
  liveQaClientMessages,
  type LiveQaServerMessage,
} from './live-qa-schema';
import type { ClassTimer } from './class-timer';
import {
  type MeetRoomMediaQualitySummary,
  meetMediaQualitySampleSchema,
} from './room-media-quality';
import type { MeetCameraRid, MeetMediaCapability } from './simulcast-layers';
import type { MeetStreamEntitlement } from './stream-tiers';
import {
  cloudflareSfuSessionDescriptionSchema,
  cloudflareSfuTrackSchema,
  meetActiveActivityIdSchema,
  type MeetRealtimePresence,
  type MeetRealtimeRecordingState,
  type MeetRealtimeRole,
  type MeetRealtimeRoomMode,
  type MeetRealtimeStageState,
  type MeetRealtimeStreamState,
  type MeetRealtimeTokenPayload,
  type MeetRealtimeTrackKind,
  type MeetRealtimeWaitingParticipant,
  meetAssistantAudioSchema,
  meetMediaStateSchema,
  meetRealtimeRecordingStateSchema,
  meetRealtimeStageStateSchema,
  meetRealtimeStreamStateSchema,
  meetRealtimeTrackKindSchema,
  meetTitleSchema,
} from './primitives';
import { normalizeDisplayNameText } from './room-display-name';
import type { MeetRoomSettingsFeature } from './room-join-qr';
import {
  type MeetStageLayoutSnapshot,
  meetStageLayoutSnapshotSchema,
} from './stage-layout-snapshot';
import {
  type MeetApprovedParticipant,
  type MeetReaction,
  type MeetRoomSettings,
  meetReactionSchema,
  meetMediaOverrideSchema,
  meetRoomSettingsPatchSchema,
} from './room-options';
import {
  type MeetSameRoomAudioGroup,
  type SameRoomAudioServerMessage,
  sameRoomAudioClientMessages,
} from './room-same-room-audio';
import {
  type SameRoomAudioTelemetryServerMessage,
  sameRoomAudioTelemetryClientMessages,
} from './room-same-room-telemetry';
import {
  type TranscriptionConsentMessage,
  type TranscriptionStateMessage,
  transcriptionConsentMessageSchema,
  transcriptionStateMessageSchema,
} from './transcription';

const requestId = z.string().trim().min(1).max(120).optional();
const participantId = z.string().uuid();

/** Where a person is in the room: the call stage, a collaboration surface, or a hub tool. */
export const meetRoomViewSchema = z.discriminatedUnion('surface', [
  z.object({ surface: z.literal('stage') }),
  z.object({ surface: z.literal('programming') }),
  z.object({ surface: z.literal('document') }),
  /** The meeting's Tuturuuu Whiteboard pane. */
  z.object({ surface: z.literal('board') }),
  z.object({
    surface: z.literal('tool'),
    toolId: z.string().regex(/^[a-z0-9-]{1,40}$/),
  }),
]);
export type MeetRoomView = z.infer<typeof meetRoomViewSchema>;

export const MEET_NAVIGATION_MODES = [
  'summon',
  'follow',
  'follow.update',
  'follow.stop',
  'activity.close',
] as const;
export type MeetNavigationMode = (typeof MEET_NAVIGATION_MODES)[number];
export const MEET_NAVIGATION_MAX_TARGETS = 200;
/**
 * How a Summon into an activity lands: alone on the stage, or next to what
 * the person already has open (the default).
 */
export const MEET_NAVIGATION_PLACEMENTS = ['only', 'alongside'] as const;
export type MeetNavigationPlacement =
  (typeof MEET_NAVIGATION_PLACEMENTS)[number];
export const MEET_ACTIVITY_PLACEMENTS = MEET_NAVIGATION_PLACEMENTS;
export const meetActivityPlacementSchema = z.enum(MEET_ACTIVITY_PLACEMENTS);
export type MeetActivityPlacement = MeetNavigationPlacement;

const navigationRequestSchema = z
  .object({
    type: z.literal('navigation.request'),
    requestId,
    mode: z.enum(MEET_NAVIGATION_MODES),
    targets: z
      .union([
        z.literal('everyone'),
        z.array(participantId).min(1).max(MEET_NAVIGATION_MAX_TARGETS),
      ])
      .optional(),
    view: meetRoomViewSchema.optional(),
    /** The leader's stage arrangement; Follow mirrors it, Summon ignores it. */
    layout: meetStageLayoutSnapshotSchema.optional(),
    /** Summon only: show the activity alone or alongside what is open. */
    placement: meetActivityPlacementSchema.optional(),
  })
  .refine((message) => message.mode === 'follow.stop' || !!message.targets, {
    message: 'targets are required',
    path: ['targets'],
  })
  .refine((message) => message.mode === 'follow.stop' || !!message.view, {
    message: 'view is required',
    path: ['view'],
  });

export const meetRealtimeClientMessageSchema = z.discriminatedUnion('type', [
  transcriptionStateMessageSchema,
  transcriptionConsentMessageSchema,
  ...liveActivityClientMessages,
  ...liveRoomActivityClientMessages,
  ...penboardClientMessages,
  ...upskiiPresentationClientMessages,
  ...liveQaClientMessages,
  ...sameRoomAudioClientMessages,
  ...sameRoomAudioTelemetryClientMessages,
  z.object({
    type: z.literal('media.quality'),
    sample: meetMediaQualitySampleSchema,
  }),
  z.object({ type: z.literal('media.quality.read'), requestId }),
  z.object({
    type: z.literal('usage.report'),
    reportId: z.uuid(),
    bytesReceived: z.number().int().min(0).max(1_000_000_000_000),
  }),
  z.object({
    type: z.literal('assistant.preferences'),
    audio: meetAssistantAudioSchema,
  }),
  z.object({
    type: z.literal('reaction.send'),
    reaction: meetReactionSchema,
  }),
  z.object({
    type: z.literal('reaction.emoji.send'),
    emoji: meetReactionEmojiSchema,
  }),
  z.object({
    type: z.literal('room.settings.update'),
    settings: meetRoomSettingsPatchSchema,
    requestId,
  }),
  z.object({
    type: z.literal('room.title.update'),
    requestId,
    title: meetTitleSchema,
  }),
  z.object({ type: z.literal('room.end'), requestId }),
  z.object({
    type: z.literal('admission.forget'),
    userId: participantId,
    requestId,
  }),
  z.object({
    displayName: z
      .string()
      .transform(normalizeDisplayNameText)
      .pipe(z.string().min(1).max(120))
      .optional(),
    media: meetMediaStateSchema.optional(),
    type: z.literal('presence.join'),
  }),
  z.object({
    media: meetMediaStateSchema,
    activeActivityId: meetActiveActivityIdSchema.nullable().optional(),
    /**
     * The board ticket's signed presence claim for the board this person
     * joined; the room verifies it before naming the board. `null` clears it.
     */
    activeBoardClaim: z.string().min(1).max(2048).nullable().optional(),
    followingUserId: z.string().uuid().nullable().optional(),
    type: z.literal('presence.update'),
  }),
  z.object({
    body: z.string().trim().min(1).max(2_000),
    requestId,
    type: z.literal('chat.message'),
    clientMessageId: z.uuid().optional(),
    attachmentIds: z.array(z.uuid()).max(5).optional(),
  }),
  // Room admins only; the room refuses anyone else.
  z.object({ requestId, type: z.literal('chat.clear') }),
  z.object({
    requestId,
    stage: meetRealtimeStageStateSchema,
    type: z.literal('stage.update'),
  }),
  // Self-service hand raise. `stage.update` stays host-only; without this a
  // participant could never raise their own hand.
  z.object({
    raised: z.boolean(),
    requestId,
    type: z.literal('hand.raise'),
  }),
  z.object({
    admit: z.boolean(),
    requestId,
    type: z.literal('admission.decide'),
    userId: participantId,
  }),
  z.object({ type: z.literal('presence.resync') }),
  z.object({
    type: z.literal('room.mediaOverride'),
    requestId,
    userId: participantId,
    override: meetMediaOverrideSchema.nullable(),
  }),
  z.object({
    type: z.literal('admission.decideAll'),
    confirmedEventExpiresAt: z.number().int().positive().optional(),
    requestId,
    admit: z.boolean(),
  }),
  z.object({
    kinds: z.array(meetRealtimeTrackKindSchema).min(1),
    requestId,
    type: z.literal('participant.mute'),
    userId: participantId,
  }),
  z.object({
    requestId,
    type: z.literal('participant.remove'),
    userId: participantId,
  }),
  z.object({
    requestId,
    type: z.literal('participant.promote'),
    userId: participantId,
  }),
  // Only the meeting creator may make or remove a room admin. `key` names a
  // stored grant, so an absent holder can still be removed.
  z
    .object({
      admin: z.boolean(),
      key: z.string().min(1).max(128).optional(),
      requestId,
      type: z.literal('participant.roomAdmin'),
      userId: participantId.optional(),
    })
    .refine((value) => !!value.userId || (!value.admin && !!value.key)),
  // Renames the sender only; it carries no target, so nobody renames another.
  z.object({
    displayName: z
      .string()
      .transform(normalizeDisplayNameText)
      .pipe(z.string().min(1).max(120)),
    requestId,
    type: z.literal('participant.rename'),
  }),
  z.object({
    recordingSessionId: z.string().trim().min(1).max(180).optional(),
    requestId,
    state: meetRealtimeRecordingStateSchema,
    type: z.literal('recording.state'),
  }),
  z.object({
    type: z.literal('media.idle'),
    requestId,
    sessionId: z.string().trim().min(1).max(180),
  }),
  z.object({
    requestId,
    sessionDescription: cloudflareSfuSessionDescriptionSchema.optional(),
    type: z.literal('sfu.session.create'),
  }),
  z.object({
    requestId,
    sessionDescription: cloudflareSfuSessionDescriptionSchema,
    sessionId: z.string().trim().min(1).max(180),
    tracks: z.array(cloudflareSfuTrackSchema).min(1).max(256),
    type: z.literal('sfu.tracks.publish'),
  }),
  z.object({
    requestId,
    // Optional by design: when pulling remote tracks the client has no offer
    // to send. Cloudflare replies with an offer, which the client answers via
    // `sfu.renegotiate`. Requiring it here forced callers to send `sdp: ''`,
    // which the schema then rejected as malformed.
    sessionDescription: cloudflareSfuSessionDescriptionSchema.optional(),
    sessionId: z.string().trim().min(1).max(180),
    tracks: z.array(cloudflareSfuTrackSchema).min(1).max(256),
    type: z.literal('sfu.tracks.subscribe'),
  }),
  z.object({
    requestId,
    sessionDescription: cloudflareSfuSessionDescriptionSchema,
    sessionId: z.string().trim().min(1).max(180),
    type: z.literal('sfu.renegotiate'),
  }),
  z.object({
    requestId,
    sessionId: z.string().trim().min(1).max(180),
    tracks: z.array(cloudflareSfuTrackSchema).min(1).max(256),
    force: z.boolean().optional(),
    subscription: z.literal(true).optional(),
    type: z.literal('sfu.tracks.close'),
  }),
  z.object({
    requestId,
    sessionId: z.string().trim().min(1).max(180),
    tracks: z.array(cloudflareSfuTrackSchema).min(1).max(64),
    type: z.literal('sfu.tracks.update'),
  }),
  z.object({
    requestId,
    state: meetRealtimeStreamStateSchema,
    type: z.literal('stream.state'),
  }),
  z.object({
    action: z.enum(['start', 'pause', 'resume', 'stop']),
    durationMs: z
      .number()
      .int()
      .min(60_000)
      .max(180 * 60_000)
      .optional(),
    requestId,
    type: z.literal('classTimer.command'),
  }),
  navigationRequestSchema,
]);

export type MeetRealtimeClientMessage = z.infer<
  typeof meetRealtimeClientMessageSchema
>;

export type MeetRealtimeSfuClientMessage = Extract<
  MeetRealtimeClientMessage,
  { type: `sfu.${string}` }
>;

export type MeetRealtimeRoomTrack = {
  cameraRids?: MeetCameraRid[];
  kind?: string;
  mid?: string;
  sessionId: string;
  trackName?: string;
  userId: string;
};

export type MeetRealtimeServerMessage =
  | { type: 'transcript.consent.nudged' }
  | { type: 'transcript.capture.invalidated'; revision: number }
  | { type: 'transcript.session.changed'; sessionId: string; active: boolean }
  | LiveActivitiesServerMessage
  | LiveRoomActivitiesServerMessage
  | import('./room-mira-voice').RoomMiraVoiceMessage
  | PenboardServerMessage
  | UpskiiPresentationServerMessage
  | UpskiiLiveProgressMessage
  | {
      type: 'upskii.native.changed';
      reason: 'join_requested' | 'join_approved' | 'updated';
    }
  | LiveQaServerMessage
  | SameRoomAudioServerMessage
  | SameRoomAudioTelemetryServerMessage
  | TranscriptionStateMessage
  | TranscriptionConsentMessage
  | {
      type: 'assistant.live';
      sessionId: string;
      active: boolean;
      ownerId: string;
    }
  | { type: 'quizArena.changed'; active: boolean; teamId?: string }
  | { type: 'assistant.share'; sessionId: string; active: boolean }
  | {
      type: 'assistant.interrupted';
      sessionId: string;
    }
  | {
      type: 'assistant.audio';
      sessionId: string;
      sequence: number;
      data: string;
      at: number;
    }
  | {
      type: 'reaction';
      reaction: MeetReaction;
      userId: string;
      createdAt: string;
    }
  | {
      /** A custom reaction: one emoji, checked by the room before broadcast. */
      type: 'reaction.emoji';
      emoji: string;
      userId: string;
      createdAt: string;
    }
  | {
      type: 'navigation';
      mode: MeetNavigationMode;
      /** Sender user id. */
      from: string;
      view?: MeetRoomView;
      /** The leader's stage arrangement on `follow` and `follow.update`. */
      layout?: MeetStageLayoutSnapshot;
      /**
       * Always true for an accepted request: only hosts and co-hosts may
       * send one, and they may open activities for the people they move.
       */
      forced: boolean;
      /**
       * The room asks people to accept a Summon or a Follow before it moves
       * them (`navigationAutoAccept` off). Absent means move at once.
       */
      ask?: boolean;
      /** Summon only: show the activity alone or alongside what is open. */
      placement?: MeetNavigationPlacement;
      createdAt: string;
      /** Set on the reply to `activity.close`, so the host knows it landed. */
      requestId?: string;
    }
  | {
      type: 'room.settings';
      settings: MeetRoomSettings;
      /** Settings features this room keeps; older rooms send none. */
      features?: MeetRoomSettingsFeature[];
      /** The room's clock when it sent these settings. */
      serverNow?: string;
      /** Set on the reply to a `room.settings.update`, so the sender sees it land. */
      requestId?: string;
    }
  | { type: 'room.title.changed'; title: string; requestId?: string }
  | {
      type: 'mira.attendee';
      attendee: import('./room-mira-attendee').MiraAttendee | null;
    }
  | { type: 'room.ended'; by?: string; requestId?: string }
  | {
      type: 'polls.changed';
      pollId: string;
      status?: 'active' | 'closed';
      resultsVisible?: boolean;
      deleted?: true;
      /** A host archived it (true) or restored it (false). */
      archived?: boolean;
      /** The participants' copy of the poll's analysis was withdrawn. */
      analysisWithdrawn?: true;
    }
  | { type: 'admission.approved'; participants: MeetApprovedParticipant[] }
  | {
      admission: 'admitted' | 'waiting';
      canManageParticipants?: boolean;
      eventHost?: true;
      expiresAt: string;
      roomExpiresAt?: string;
      limits: MeetRealtimeTokenPayload['limits'];
      mode: MeetRealtimeRoomMode;
      role: MeetRealtimeRole;
      classRole?: 'host' | 'cohost' | 'participant';
      classViewersAvailable?: boolean;
      classAttendanceEnabled?: boolean;
      classTimerEnabled?: boolean;
      classTimer?: ClassTimer | null;
      sameRoomAudioEnabled?: boolean;
      sameRoomAudioGroups?: MeetSameRoomAudioGroup[];
      serverNow?: string;
      roomId: string;
      stage: MeetRealtimeStageState;
      type: 'ready';
      mediaCapabilities?: MeetMediaCapability[];
      /** This participant's signed stream ceilings. */
      streamLimits?: MeetStreamEntitlement;
      resumed?: boolean;
      tracks?: MeetRealtimeRoomTrack[];
      userId: string;
    }
  | {
      type: 'classTimer';
      timer: ClassTimer | null;
      serverNow: string;
    }
  | {
      presence: MeetRealtimePresence[];
      seq?: number;
      roomId: string;
      type: 'presence';
    }
  | {
      type: 'presence.delta';
      roomId: string;
      seq: number;
      upserted: MeetRealtimePresence[];
      removed: string[];
    }
  | { type: 'guest.eventRejoinRequired' }
  | {
      type: 'admission.bulkResult';
      admitted: number;
      denied: number;
      remaining: number;
      requestId?: string;
    }
  | {
      accountId?: string;
      avatarUrl?: string;
      assistant?: boolean;
      attachmentIds?: string[];
      body: string;
      createdAt: string;
      displayName: string;
      /** Author identity markers copied from presence. Labelling only. */
      guest?: true;
      external?: true;
      id: string;
      /**
       * A room Mira system line; clients show it in their own locale and
       * show one line per acceptance `revision`.
       */
      notice?: {
        kind: 'mira.on' | 'mira.off';
        by?: string;
        revision?: number;
      };
      /** A room system line, such as a room admin clearing the chat. */
      system?: { kind: 'chat.cleared'; by: string };
      requestId?: string;
      type: 'chat.message';
      replayed?: boolean;
      replyToMessageId?: string;
      /** Mira answered this unmentioned question on her own. */
      proactive?: true;
      clientMessageId?: string;
      retained?: boolean;
      userId: string;
    }
  | {
      /** A room admin cleared the room chat for everyone at `clearedAt`. */
      type: 'chat.cleared';
      clearedAt: string;
      by: string;
      requestId?: string;
    }
  | {
      requestId?: string;
      stage: MeetRealtimeStageState;
      type: 'stage';
    }
  | {
      participants: MeetRealtimeWaitingParticipant[];
      type: 'admission.pending';
    }
  | {
      admitted: boolean;
      decidedBy: string;
      type: 'admission.result';
      roomExpiresAt?: string;
      role?: MeetRealtimeRole;
    }
  | {
      by: string;
      kinds: MeetRealtimeTrackKind[];
      requestId?: string;
      type: 'participant.muted';
      userId: string;
    }
  | {
      by: string;
      requestId?: string;
      type: 'participant.removed';
      userId: string;
    }
  | {
      admin: boolean;
      by: string;
      /**
       * The stored grant's key, sent only to the creator so they can remove
       * the grant while its holder is away.
       */
      key?: string;
      requestId?: string;
      type: 'participant.roomAdmin';
      userId?: string;
    }
  | {
      displayName: string;
      requestId?: string;
      type: 'participant.renamed';
      userId: string;
    }
  | {
      ownerDeviceId?: string;
      recordingSessionId?: string;
      requestId?: string;
      state: MeetRealtimeRecordingState;
      type: 'recording.state';
    }
  | {
      action: MeetRealtimeClientMessage['type'];
      requestId?: string;
      result: unknown;
      type: 'sfu.response';
    }
  | {
      requestId?: string;
      sessionId: string;
      tracks: MeetRealtimeRoomTrack[];
      type: 'track.published' | 'track.closed';
      userId: string;
    }
  | {
      requestId?: string;
      state: MeetRealtimeStreamState;
      type: 'stream.state';
    }
  | {
      requestId?: string;
      summary: MeetRoomMediaQualitySummary;
      type: 'media.quality.summary';
    }
  | {
      /** Sent when reported stats exceed the entitlement: clamp to it. */
      limits: MeetStreamEntitlement;
      type: 'stream.limits';
    }
  | {
      error: string;
      requestId?: string;
      type: 'error';
    };
