import { changesEventRoomPolicy } from './event-room-controls';
import { activeMeetEvent, MEET_EVENT_DURATION_MS } from './event-admission';
import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
} from './messages';
import {
  canEnableMeetClassViewers,
  canMeetRealtimeLeadActivities,
  canMeetRealtimeManageParticipants,
  canRenameMeetRoom,
  clampMeetMedia,
  isMeetMediaLocked,
  meetTrackKind,
} from './permissions';
import { targetsHostFromCoHost } from './room-admins';
import type {
  MeetRealtimePresence,
  MeetRealtimeTrackKind,
  MeetRealtimeTokenPayload,
} from './primitives';
import {
  meetPresenceMessage,
  meetTrackKey,
  type MeetRoomSnapshot,
} from './room';
import { isSingleEmoji } from './reaction-emoji';
import { MEET_REACTION_COOLDOWN_MS, reactionActor } from './room-reactions';
import { startRoomBudget } from './room-budget';
import {
  MEET_JOIN_QR_SETTING_KEYS,
  meetRoomSettingsFeatures,
  stampMeetJoinQr,
} from './room-join-qr';
import type { MeetApprovedParticipant, MeetRoomSettings } from './room-options';
import type { MeetWorkspaceRoomDefaults } from './room-defaults-schema';
import { publicationCleanupKey } from './room-tracks';
import { recordRoomSettingOverrides } from './room-workspace-defaults';
import { meetClassFeatures } from './class-features';
import { endMeetRoom } from './room-ending';
import {
  approvalGrantsAccess,
  memberGrantsAccess,
  seatedWithAccess,
} from './room-admission-policy';
import { canAcceptMiraRoom } from './room-mira-acceptance';
import { denied, outcome } from './room-outcome';
import { applyTranscription } from './transcription';

/**
 * Room settings that share the workspace's data or open the room to people
 * without an account. Only the host and co-hosts from the workspace change
 * them; a co-host from outside the workspace does not.
 */
const MEET_WORKSPACE_DATA_SETTING_KEYS: readonly string[] = [
  'shareRecordings',
  'allowParticipantRecording',
  'publicLinkPreview',
  'allowAnonymousGuests',
  'saveChat',
];

/**
 * Room settings the activity lead (the host and the co-hosts) may write:
 * who may open the room's tools, whether Follow & Summon move people at once,
 * the activity that opens for everyone who joins, and whether people may open
 * an activity just for themselves.
 */
export const MEET_ACTIVITY_SETTING_KEYS: readonly string[] = [
  'advancedTools',
  'navigationAutoAccept',
  'defaultActivity',
  'personalActivities',
];

export function approvedParticipantsMessage(
  state: MeetRoomSnapshot
): MeetRealtimeServerMessage {
  return {
    type: 'admission.approved',
    participants: Object.values(state.approved ?? {}),
  };
}
export function roomSettingsMessage(state: MeetRoomSnapshot, now?: string) {
  return {
    type: 'room.settings' as const,
    settings: state.settings ?? { shareNotes: false },
    features: meetRoomSettingsFeatures(state),
    ...(now ? { serverNow: now } : {}),
  } satisfies MeetRealtimeServerMessage;
}
/**
 * Recordings are readable by the host, and by an approved account when the
 * host shares recordings. An account is approved when it is in the room, the
 * host approved it, or the server vouched for its workspace membership and
 * the host has not removed or denied it.
 */
export function canReadRoomRecordings(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload
) {
  if (token.role === 'host') return true;
  if (!state.settings?.shareRecordings) return false;
  const accountId = token.accountId ?? token.userId;
  return (
    seatedWithAccess(state, accountId) ||
    approvalGrantsAccess(state, accountId) ||
    memberGrantsAccess(state, accountId, token.scopes)
  );
}

export function canReadRoomNotes(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload
) {
  return (
    token.role === 'host' ||
    Boolean(
      (state.ended
        ? state.settings?.shareNotesAfterMeeting
        : state.settings?.shareNotes) &&
      (state.presence[token.userId] ||
        Object.values(state.presence).some(
          (person) =>
            (person.accountId ?? person.userId) ===
            (token.accountId ?? token.userId)
        ) ||
        state.approved?.[token.accountId ?? token.userId] ||
        state.approved?.[token.userId])
    )
  );
}
/**
 * Turning note sharing on is Meet AI behavior, so it follows the pilot gate at
 * the authoritative write. Turning it off is always allowed.
 */
export function enablesNoteSharing(settings: {
  shareNotes?: boolean;
  shareNotesAfterMeeting?: boolean;
}) {
  return (
    settings.shareNotes === true || settings.shareNotesAfterMeeting === true
  );
}
export function applyRoomControl(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string,
  notesEligible = false,
  features = meetClassFeatures()
) {
  const transcription = applyTranscription(state, message, token);
  if (transcription) return transcription;
  if (
    message.type === 'reaction.send' ||
    message.type === 'reaction.emoji.send'
  ) {
    if (!state.presence[token.userId])
      return denied(state, 'awaiting_admission');
    // Built-in and custom reactions share one limit per signed account or
    // guest session, so a second device or a new device id cannot skip it.
    const time = Date.parse(now);
    const actor = reactionActor(token);
    if (time - (state.lastReactionAt?.[actor] ?? 0) < MEET_REACTION_COOLDOWN_MS)
      return outcome(state);
    // The schema already refused anything but one emoji; this check keeps the
    // broadcast safe if the message reaches here by another path.
    if (message.type === 'reaction.emoji.send' && !isSingleEmoji(message.emoji))
      return outcome(state);
    return outcome(
      {
        ...state,
        lastReactionAt: { ...state.lastReactionAt, [actor]: time },
      },
      {
        broadcast: [
          message.type === 'reaction.send'
            ? {
                type: 'reaction',
                reaction: message.reaction,
                userId: token.userId,
                createdAt: now,
              }
            : {
                type: 'reaction.emoji',
                emoji: message.emoji,
                userId: token.userId,
                createdAt: now,
              },
        ],
      }
    );
  }
  if (
    ![
      'room.settings.update',
      'room.mediaOverride',
      'room.title.update',
      'room.end',
      'admission.forget',
    ].includes(message.type)
  )
    return null;
  const managesMedia =
    message.type === 'room.mediaOverride' ||
    (message.type === 'room.settings.update' &&
      Object.keys(message.settings).every((key) =>
        [
          'micsLocked',
          'camerasLocked',
          'screensLocked',
          'mediaOverrides',
        ].includes(key)
      ));
  const activityKeys = Object.keys(
    message.type === 'room.settings.update' ? message.settings : {}
  );
  // Mira's meeting language follows Mira's own room authority: whoever can
  // invite or control Mira's room voice sets the language it speaks.
  const setsAssistantLanguage =
    activityKeys.length > 0 &&
    activityKeys.every((key) => key === 'assistantLanguage');
  if (setsAssistantLanguage && !canAcceptMiraRoom(state, token))
    return denied(
      state,
      'permission_denied',
      'requestId' in message ? message.requestId : undefined
    );
  // Activity settings follow the activity lead; join-QR settings follow
  // participant management. A patch mixing both needs both.
  const activitySettings = activityKeys.some((key) =>
    MEET_ACTIVITY_SETTING_KEYS.includes(key)
  );
  const joinQrSettings = activityKeys.some((key) =>
    (MEET_JOIN_QR_SETTING_KEYS as readonly string[]).includes(key)
  );
  const managesAdvancedTools =
    activityKeys.length > 0 &&
    activityKeys.every(
      (key) =>
        MEET_ACTIVITY_SETTING_KEYS.includes(key) ||
        (MEET_JOIN_QR_SETTING_KEYS as readonly string[]).includes(key)
    );
  const requiresPresence = managesMedia || managesAdvancedTools;
  const lacksCapability = managesMedia
    ? !canMeetRealtimeManageParticipants(token)
    : (activitySettings && !canMeetRealtimeLeadActivities(token)) ||
      (joinQrSettings && !canMeetRealtimeManageParticipants(token));
  // A present co-host renames the meeting like the host does.
  const renamesAsCoHost =
    message.type === 'room.title.update' &&
    !!state.presence[token.userId] &&
    canRenameMeetRoom(token);
  // Every other control is the host's or a present co-host's, except ending
  // the meeting for everyone, which stays with the host. Renaming keeps its
  // own rename check above.
  const coHostControl =
    message.type !== 'room.end' &&
    message.type !== 'room.title.update' &&
    !!state.presence[token.userId] &&
    canMeetRealtimeLeadActivities(token);
  const outsideWorkspaceDataChange =
    token.role !== 'host' &&
    (!!token.guest || token.admission === 'lobby') &&
    activityKeys.some((key) => MEET_WORKSPACE_DATA_SETTING_KEYS.includes(key));
  const targets =
    message.type === 'room.mediaOverride' || message.type === 'admission.forget'
      ? [message.userId]
      : message.type === 'room.settings.update' &&
          message.settings.mediaOverrides
        ? Object.keys(message.settings.mediaOverrides)
        : [];
  if (
    (requiresPresence && (!state.presence[token.userId] || lacksCapability)) ||
    (!requiresPresence &&
      token.role !== 'host' &&
      !coHostControl &&
      !renamesAsCoHost &&
      !setsAssistantLanguage) ||
    outsideWorkspaceDataChange ||
    targets.some((target) => targetsHostFromCoHost(state, token, target))
  )
    return denied(
      state,
      'permission_denied',
      'requestId' in message ? message.requestId : undefined
    );
  if (message.type === 'room.title.update')
    return outcome(state, {
      reply: [
        {
          type: 'room.title.changed',
          title: message.title,
          requestId: message.requestId,
        },
      ],
      broadcast: [{ type: 'room.title.changed', title: message.title }],
    });
  if (message.type === 'room.mediaOverride') {
    if (!state.presence[message.userId])
      return denied(state, 'participant_not_found', message.requestId);
    const mediaOverrides = { ...state.settings?.mediaOverrides };
    if (message.override === null) delete mediaOverrides[message.userId];
    else
      mediaOverrides[message.userId] = {
        ...mediaOverrides[message.userId],
        ...message.override,
      };
    if (Object.keys(mediaOverrides).length > 256)
      return denied(state, 'media_override_limit_reached', message.requestId);
    return applyMeetRoomSettings(
      state,
      { shareNotes: false, ...state.settings, mediaOverrides },
      token,
      now
    );
  }
  if (message.type === 'room.settings.update') {
    if (changesEventRoomPolicy(token, message.settings))
      return denied(state, 'permission_denied', message.requestId);
    const { eventMode, ...patch } = message.settings;
    if (eventMode && (!token.eventHost || !state.presence[token.userId]))
      return denied(state, 'permission_denied', message.requestId);
    const nowMs = Date.parse(now);
    const activeEvent = activeMeetEvent(
      state.settings?.eventModeExpiresAt,
      nowMs
    );
    const disabling =
      typeof eventMode === 'object' && eventMode.disable === activeEvent;
    const clearExpiredConfirmation =
      typeof eventMode === 'object' &&
      !activeEvent &&
      eventMode.disable === state.settings?.eventModeExpiresAt;
    const nextExpiry = nowMs + MEET_EVENT_DURATION_MS;
    const enabling =
      eventMode === true &&
      !activeEvent &&
      nextExpiry !== state.earlyClosedEventExpiresAt;
    const changedEvent = enabling
      ? nextExpiry
      : disabling
        ? activeEvent
        : undefined;
    if (
      message.settings.viewersByDefault !== undefined &&
      (!state.presence[token.userId] || !canEnableMeetClassViewers(token))
    )
      return denied(state, 'permission_denied', message.requestId);
    const maximum = Math.min(
      state.budget?.maxParticipants ?? 100,
      token.limits.maxParticipants ?? state.budget?.maxParticipants ?? 0
    );
    if (
      (message.settings.maxParticipants !== undefined ||
        message.settings.admissionClosed !== undefined) &&
      (!maximum ||
        (message.settings.maxParticipants !== undefined &&
          message.settings.maxParticipants > maximum))
    )
      return denied(state, 'permission_denied', message.requestId);
    if (!notesEligible && enablesNoteSharing(message.settings))
      return denied(
        state,
        'permission_denied',
        'requestId' in message ? message.requestId : undefined
      );
    const applied =
      eventMode !== undefined &&
      !changedEvent &&
      !clearExpiredConfirmation &&
      Object.keys(patch).length === 0
        ? outcome(state)
        : applyMeetRoomSettings(
            changedEvent
              ? {
                  ...state,
                  earlyClosedEventExpiresAt: disabling
                    ? changedEvent
                    : undefined,
                  eventActivationAudit: [
                    ...(state.eventActivationAudit ?? []).slice(-255),
                    {
                      action: disabling ? 'event_disabled' : 'event_enabled',
                      roomId: token.roomId,
                      meetingId: token.meetingId,
                      wsId: token.wsId,
                      actorId: token.accountId ?? token.userId,
                      at: now,
                      expiresAt: changedEvent,
                    },
                  ],
                }
              : state,
            stampMeetJoinQr(
              {
                shareNotes: false,
                ...state.settings,
                ...patch,
                ...(changedEvent || clearExpiredConfirmation
                  ? { eventModeExpiresAt: enabling ? changedEvent : undefined }
                  : {}),
              },
              message.settings,
              now
            ),
            token,
            now,
            patch
          );
    if (disabling) {
      for (const waiter of Object.values(state.waiting))
        if (waiter.guest && waiter.eventProof === activeEvent)
          applied.direct.push({
            userId: waiter.userId,
            message: { type: 'guest.eventRejoinRequired' },
          });
      for (const person of Object.values(state.presence))
        if (
          person.guest &&
          state.approved?.[person.accountId ?? person.userId]?.eventProof ===
            activeEvent
        )
          applied.direct.push({
            userId: person.userId,
            message: { type: 'guest.eventRejoinRequired' },
          });
    }
    // The sender's request settles on the settings the room now holds, so a
    // value the room did not keep is visible to the sender.
    return message.requestId
      ? {
          ...applied,
          reply: [
            ...applied.reply,
            {
              ...roomSettingsMessage(applied.state, now),
              requestId: message.requestId,
            },
          ],
        }
      : applied;
  }
  if (message.type === 'admission.forget') {
    const approved = { ...state.approved };
    delete approved[message.userId];
    const accountId =
      state.presence[message.userId]?.accountId ??
      state.waiting[message.userId]?.accountId;
    if (accountId) delete approved[accountId];
    const next = { ...state, approved };
    return outcome(next, { toManagers: [approvedParticipantsMessage(next)] });
  }
  if (message.type === 'room.end') {
    return outcome(endMeetRoom(state, now, features), {
      reply: [
        {
          type: 'room.ended',
          by: token.userId,
          requestId: message.requestId,
        },
      ],
      broadcast: [{ type: 'room.ended', by: token.userId }],
      disconnect: [
        ...new Set([
          ...Object.keys(state.presence),
          ...Object.keys(state.waiting),
        ]),
      ],
    });
  }
  return null;
}

/** Remember admission when it occurs, so ending a room cannot undo a later revocation. */
export function rememberAdmission(
  state: MeetRoomSnapshot,
  person: MeetRealtimePresence,
  promotion?: 'promoted',
  admission?: {
    eventProof?: number;
    admissionEventExpiresAt?: number;
    admittedAt?: number;
  }
) {
  if (person.role === 'host') return state.approved;
  const accountId = person.accountId ?? person.userId;
  const prior = state.approved?.[accountId];
  const { eventProof, admissionEventExpiresAt } = admission ?? prior ?? {};
  const admittedAt = admission?.admittedAt ?? prior?.admittedAt;
  const priorRole = prior?.classMediaRole;
  const classMediaRole: MeetApprovedParticipant['classMediaRole'] =
    promotion ??
    priorRole ??
    (person.nonClassMedia === false ? person.role : undefined);
  return {
    ...state.approved,
    [accountId]: {
      userId: accountId,
      displayName: person.displayName,
      avatarUrl: person.avatarUrl,
      ...(classMediaRole ? { classMediaRole } : {}),
      ...(person.guest ? { guest: true as const } : {}),
      ...(eventProof ? { eventProof } : {}),
      ...(admissionEventExpiresAt ? { admissionEventExpiresAt } : {}),
      ...(admittedAt !== undefined ? { admittedAt } : {}),
      ...(person.external ? { external: true as const } : {}),
    },
  };
}

export function applyMeetRoomSettings(
  state: MeetRoomSnapshot,
  settings: MeetRoomSettings,
  token: MeetRealtimeTokenPayload,
  now: string,
  hostPatch?: MeetWorkspaceRoomDefaults,
  /** Presence before a role change, when the settings themselves are unchanged. */
  previousPresence?: MeetRoomSnapshot['presence']
) {
  const settingsOverrides =
    hostPatch && recordRoomSettingOverrides(state, hostPatch);
  const next = {
    ...state,
    settings,
    ...(settingsOverrides ? { settingsOverrides } : {}),
  };
  const messages: MeetRealtimeServerMessage[] = [
    roomSettingsMessage(next, now),
  ];
  const kinds = ['audio', 'video', 'screen', 'screen_audio'] as const;
  const revoked = new Map<string, Set<MeetRealtimeTrackKind>>();
  for (const person of Object.values(state.presence)) {
    const locked = kinds.filter(
      (kind) =>
        isMeetMediaLocked(settings, person, kind) &&
        !isMeetMediaLocked(
          state.settings,
          previousPresence?.[person.userId] ?? person,
          kind
        )
    );
    if (!locked.length) continue;
    revoked.set(person.userId, new Set(locked));
    const media = clampMeetMedia(settings, person, person.media);
    if (next.presence === state.presence) next.presence = { ...state.presence };
    next.presence[person.userId] = { ...person, media };
    messages.push({
      type: 'participant.muted',
      by: token.userId,
      userId: person.userId,
      kinds: locked,
    });
  }

  const retired = Object.values(state.tracks).filter((track) =>
    revoked.get(track.userId)?.has(meetTrackKind(track))
  );
  if (retired.length) {
    const groups = new Map<string, typeof retired>();
    next.tracks = { ...state.tracks };
    for (const track of retired) {
      delete next.tracks[meetTrackKey(track)];
      const key = JSON.stringify([track.userId, track.sessionId]);
      const group = groups.get(key) ?? [];
      group.push(track);
      groups.set(key, group);
    }
    for (const tracks of groups.values()) {
      const first = tracks[0]!;
      messages.push({
        type: 'track.closed',
        userId: first.userId,
        sessionId: first.sessionId,
        tracks,
      });
    }
    const budget = startRoomBudget(next, token, Date.parse(now)).budget;
    if (budget)
      next.budget = {
        ...budget,
        cleanupAttempts: 0,
        cleanupStartedAt: undefined,
        cleanupStopped: undefined,
        cleanupStoppedAt: undefined,
        nextCleanupAt: 0,
        pendingPublications: [
          ...new Map(
            [...(budget.pendingPublications ?? []), ...retired].map((track) => [
              publicationCleanupKey(track),
              track,
            ])
          ).values(),
        ],
      };
  }
  if (next.presence !== (previousPresence ?? state.presence))
    messages.push(meetPresenceMessage(next, token.roomId));
  return outcome(next, { broadcast: messages });
}
