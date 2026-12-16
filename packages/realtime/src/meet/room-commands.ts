import { eventRoomAllowsOperation } from './event-room-controls';
import {
  attendanceIdentity,
  attendancePatch,
  closeAttendanceWhenCollectionStops,
  openAttendanceInterval,
  renameOpenAttendance,
} from './attendance-ledger';
import { meetClassFeatures } from './class-features';
import { classTimerServerMessage, presentClassTimer } from './class-timer';
import type { MeetRealtimeSfuClientMessage } from './messages';
import type { MeetRealtimePresence } from './primitives';
import {
  canMeetRealtimeManageParticipants,
  clampMeetMedia,
  canMeetRealtimeUpdateStage,
  hasMeetRealtimeScope,
  MEET_REALTIME_SCOPES,
} from './permissions';
import {
  createMeetPresence,
  type MeetRoomCommand,
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetAdmissionPendingMessage,
  meetPresenceMessage,
  releaseParticipant,
} from './room';
import {
  accountRoomTime,
  expireRoomBudget,
  roomCapacityError,
} from './room-budget';
import { applyChatMessage } from './room-chat';
import { applyRoomChatClear } from './room-chat-clear';
import { applyRoomControl, approvedParticipantsMessage } from './room-controls';
import { lobbyDisplayName, stripLegacyGuestSuffix } from './room-display-name';
import { recordWorkspaceMember } from './room-workspace-members';
import { applyRoomNavigation } from './room-navigation';
import {
  applyLiveRoomActivity,
  gateRoomActivities,
  refusesPersonalActivity,
} from './room-activities';
import { applySameRoomAudioCommand } from './room-same-room-audio';
import { applySameRoomTelemetryCommand } from './room-same-room-telemetry';
import {
  hasMeetMediaContextConflict,
  promoteMeetViewer,
  resolveMeetRoomMediaRole,
} from './room-media-role';
import { retireIdlePublication } from './room-idle';
import { applyRoomAdminCommand } from './room-admin-command';
import { targetsHostFromCoHost } from './room-admins';
import {
  applyBoardClaim,
  dropExpiredBoardKeys,
  epochSeconds,
} from './room-board-presence';
import { denied, outcome } from './room-outcome';
import { applyRecording } from './room-recording';
import { applyParticipantRename } from './room-rename';
import { applySfuCommand } from './room-sfu';
import { recordRemovedGuest } from './room-removed-guests';
import { revokeSelfCapture } from './room-self-capture-state';
import { applyUsageReport, createRoomUsage } from './room-usage';
import {
  applyMediaQualityReport,
  summarizeRoomMediaQuality,
} from './room-media-quality';
import {
  exceedsMeetStreamEntitlement,
  resolveMeetStreamEntitlement,
} from './stream-tiers';
import {
  admitWaitingSignedIn,
  blockAutoAdmission,
  decideRoomAdmission,
} from './room-admission';

export function applyMeetRoomCommand(
  state: MeetRoomSnapshot,
  command: MeetRoomCommand
): MeetRoomOutcome {
  if (!(command.classFeatures ?? meetClassFeatures()).timer)
    return dispatchMeetRoomCommand(state, command);
  const current = state.classTimer ?? null;
  const presented = presentClassTimer(current, command.now);
  const statusFlipped =
    (current?.status ?? null) !== (presented?.status ?? null);
  const settled =
    presented === current ? state : { ...state, classTimer: presented };
  const result = dispatchMeetRoomCommand(settled, command);
  if (
    !statusFlipped ||
    result.broadcast.some((entry) => entry.type === 'classTimer')
  )
    return result;
  return {
    ...result,
    broadcast: [
      classTimerServerMessage(result.state.classTimer ?? null, command.now),
      ...result.broadcast,
    ],
  };
}

function dispatchMeetRoomCommand(
  state: MeetRoomSnapshot,
  {
    message,
    now,
    token: signedToken,
    notesEligible,
    canCloseSubscriptions,
    requireAdmission,
    classFeatures = meetClassFeatures(),
    boardClaim,
  }: MeetRoomCommand
): MeetRoomOutcome {
  const token = resolveMeetRoomMediaRole(state, signedToken);
  const { roomId, userId } = token;
  state = gateRoomActivities(state, token, classFeatures);
  const sealed = closeAttendanceWhenCollectionStops(
    state.attendance,
    classFeatures.attendance,
    now
  );
  if (sealed !== state.attendance)
    state = { ...state, attendance: sealed ?? [] };
  state = accountRoomTime(state, Date.parse(now));
  if (!eventRoomAllowsOperation(token, message.type))
    return denied(
      state,
      'permission_denied',
      'requestId' in message ? message.requestId : undefined
    );
  const expired = expireRoomBudget(state, Date.parse(now), classFeatures);
  if (expired) return expired;
  if (state.ended)
    return outcome(state, {
      reply: [{ type: 'room.ended' }],
      disconnect: [userId],
    });
  if (hasMeetMediaContextConflict(state, token))
    return denied(state, 'room_mode_conflict');

  if (requireAdmission && !state.presence[userId] && !state.waiting[userId])
    return denied(state, 'awaiting_admission');
  // A participant still in the lobby may do nothing but wait.
  if (state.waiting[userId] && message.type !== 'presence.join') {
    return denied(state, 'awaiting_admission');
  }

  const control = applyRoomControl(
    state,
    message,
    token,
    now,
    notesEligible,
    classFeatures
  );
  if (control)
    return message.type === 'room.settings.update' &&
      control.state.settings?.skipLobby &&
      !state.settings?.skipLobby
      ? admitWaitingSignedIn(control, token, now, classFeatures)
      : control;
  const navigation = applyRoomNavigation(state, message, token, now);
  if (navigation) return navigation;
  const live = applyLiveRoomActivity(state, message, token, now, classFeatures);
  if (live) return live;
  const sameRoomAudio = applySameRoomAudioCommand(
    state,
    message,
    token,
    now,
    classFeatures
  );
  if (sameRoomAudio) return sameRoomAudio;
  const sameRoomTelemetry = applySameRoomTelemetryCommand(
    state,
    message,
    token,
    now,
    classFeatures
  );
  if (sameRoomTelemetry) return sameRoomTelemetry;
  switch (message.type) {
    case 'participant.promote':
      return promoteMeetViewer(state, token, message.userId, message.requestId);
    case 'participant.roomAdmin':
      return applyRoomAdminCommand(state, token, message, now);
    case 'participant.rename':
      return applyParticipantRename(state, message, token, classFeatures);
    case 'assistant.preferences': {
      if (
        message.audio.microphoneEnabled &&
        (!state.liveAssistant ||
          message.audio.sessionId !== state.liveAssistant.sessionId)
      )
        return denied(state, 'assistant_session_changed');
      const existing = state.presence[userId];
      if (!existing) return denied(state, 'awaiting_admission');
      const next = {
        ...state,
        presence: {
          ...state.presence,
          [userId]: {
            ...existing,
            assistantAudio: message.audio,
            lastSeenAt: now,
          },
        },
      };
      return outcome(next, { broadcast: [meetPresenceMessage(next, roomId)] });
    }
    case 'presence.join': {
      const capacityError = roomCapacityError(state, token);
      if (capacityError) return denied(state, capacityError);
      if (state.waiting[userId]) {
        if (!message.displayName) return outcome(state);
        const displayName = lobbyDisplayName(message.displayName);
        // An unchanged name never re-notifies managers (limits prompt spam).
        if (displayName === state.waiting[userId].displayName)
          return outcome(state);
        const next: MeetRoomSnapshot = {
          ...state,
          waiting: {
            ...state.waiting,
            [userId]: {
              ...state.waiting[userId],
              displayName,
            },
          },
        };
        return outcome(next, {
          toManagers: [meetAdmissionPendingMessage(next)],
        });
      }

      const prior = state.presence[userId];
      const person = createMeetPresence(
        {
          ...token,
          displayName:
            token.admission === 'lobby'
              ? stripLegacyGuestSuffix(
                  prior?.displayName ??
                    state.approved?.[token.accountId ?? userId]?.displayName ??
                    token.displayName ??
                    ''
                ) || undefined
              : message.displayName || token.displayName,
        },
        now,
        message.media
      );
      const joined = {
        ...person,
        media: clampMeetMedia(state.settings, person, person.media),
        joinedAt: prior?.joinedAt ?? now,
        assistantAudio: prior?.assistantAudio,
      };
      const attendance =
        classFeatures.attendance && !token.excludeAnalytics && !token.qaTest
          ? prior
            ? renameOpenAttendance(state.attendance, userId, joined.displayName)
            : openAttendanceInterval(state.attendance, {
                deviceUserId: userId,
                joinedAt: joined.joinedAt,
                ...attendanceIdentity({
                  ...token,
                  displayName: joined.displayName,
                }),
              })
          : undefined;
      const next = {
        ...state,
        ...(attendance ? attendancePatch(state, attendance) : {}),
        presence: {
          ...state.presence,
          [userId]: joined,
        },
        workspaceMembers: recordWorkspaceMember(state, token),
      };
      return outcome(next, {
        broadcast: [meetPresenceMessage(next, roomId)],
      });
    }

    case 'presence.update': {
      const capacityError = roomCapacityError(state, token);
      if (capacityError) return denied(state, capacityError);
      if (refusesPersonalActivity(state, token, message.activeActivityId))
        return denied(state, 'personal_activities_off');
      const existing = state.presence[userId] ?? createMeetPresence(token, now);
      const updated: MeetRealtimePresence = {
        ...existing,
        lastSeenAt: now,
        media: clampMeetMedia(state.settings, existing, message.media),
      };
      if (message.activeActivityId === null) delete updated.activeActivityId;
      else if (message.activeActivityId !== undefined)
        updated.activeActivityId = message.activeActivityId;
      applyBoardClaim(updated, message, boardClaim);
      if (message.followingUserId === null) delete updated.followingUserId;
      else if (message.followingUserId !== undefined) {
        if (
          message.followingUserId === userId ||
          !state.presence[message.followingUserId]
        ) {
          return denied(state, 'participant_not_found');
        }
        updated.followingUserId = message.followingUserId;
      }
      const next = {
        ...state,
        presence: dropExpiredBoardKeys(
          { ...state.presence, [userId]: updated },
          epochSeconds(now)
        ),
      };
      return outcome(next, {
        broadcast: [meetPresenceMessage(next, roomId)],
      });
    }

    case 'media.quality':
      if (!state.presence[userId]) return denied(state, 'awaiting_admission');
      {
        // Send stats over the signed entitlement are flagged for managers and
        // the reporting socket is told its limits again when it first
        // drifts. Advisory: the SFU offers no per-track caps to enforce.
        const entitlement = resolveMeetStreamEntitlement(token.limits.stream);
        const over = exceedsMeetStreamEntitlement(message.sample, entitlement);
        const wasOver = !!state.mediaQuality?.[userId]?.overEntitlement;
        return outcome(
          {
            ...state,
            mediaQuality: applyMediaQualityReport(
              state.mediaQuality,
              userId,
              message.sample,
              Date.parse(now),
              over
            ),
          },
          over && !wasOver
            ? { reply: [{ type: 'stream.limits', limits: entitlement }] }
            : {}
        );
      }

    case 'media.quality.read':
      if (!state.presence[userId] || !canMeetRealtimeManageParticipants(token))
        return denied(state, 'permission_denied', message.requestId);
      return outcome(state, {
        reply: [
          {
            type: 'media.quality.summary',
            requestId: message.requestId,
            summary: summarizeRoomMediaQuality(
              state.mediaQuality,
              Date.parse(now)
            ),
          },
        ],
      });

    case 'usage.report':
      if (!state.presence[userId]) return denied(state, 'awaiting_admission');
      if (token.excludeBilling || token.excludeAnalytics || token.qaTest) {
        return outcome(state);
      }
      return outcome({
        ...state,
        usage: applyUsageReport(
          state.usage ?? createRoomUsage(now),
          userId,
          message.reportId,
          message.bytesReceived,
          now
        ),
      });

    case 'chat.message':
      return applyChatMessage(state, message, token, now);

    case 'chat.clear': {
      const cleared = state.presence[userId]
        ? applyRoomChatClear(
            state,
            token,
            { action: 'chat.clear' },
            Date.parse(now)
          )
        : null;
      if (!cleared || cleared.status === 403)
        return denied(state, 'permission_denied', message.requestId);
      const frames = cleared.messages ?? [];
      return outcome(cleared.state, {
        direct: Object.keys(state.presence)
          .filter((id) => id !== userId)
          .flatMap((id) =>
            frames.map((frame) => ({ userId: id, message: frame }))
          ),
        reply: frames.map((frame) =>
          frame.type === 'chat.cleared'
            ? { ...frame, requestId: message.requestId }
            : frame
        ),
      });
    }

    case 'stage.update': {
      if (!canMeetRealtimeUpdateStage(token)) {
        return denied(state, 'stage_update_not_allowed', message.requestId);
      }
      const next = { ...state, stage: message.stage };
      return outcome(next, {
        broadcast: [
          { requestId: message.requestId, stage: next.stage, type: 'stage' },
        ],
      });
    }

    case 'hand.raise': {
      const raised = new Set(state.stage.raisedHandUserIds);
      if (message.raised) {
        raised.add(userId);
      } else {
        raised.delete(userId);
      }
      const next = {
        ...state,
        stage: { ...state.stage, raisedHandUserIds: [...raised] },
      };
      return outcome(next, {
        broadcast: [
          { requestId: message.requestId, stage: next.stage, type: 'stage' },
        ],
      });
    }

    case 'admission.decide':
    case 'admission.decideAll':
      return decideRoomAdmission(state, message, token, now, classFeatures);
    case 'presence.resync':
      return state.presence[userId]
        ? outcome(state, { reply: [meetPresenceMessage(state, roomId)] })
        : denied(state, 'awaiting_admission');

    case 'participant.mute': {
      if (
        !canMeetRealtimeManageParticipants(token) ||
        targetsHostFromCoHost(state, token, message.userId)
      ) {
        return denied(state, 'permission_denied', message.requestId);
      }

      const target = state.presence[message.userId];
      if (!target) {
        return denied(state, 'participant_not_found', message.requestId);
      }

      const media = { ...target.media };
      for (const kind of message.kinds) {
        if (kind === 'audio') media.audioEnabled = false;
        if (kind === 'video') media.videoEnabled = false;
        if (kind === 'screen') media.screenEnabled = false;
      }

      const next = {
        ...state,
        presence: {
          ...state.presence,
          [message.userId]: { ...target, lastSeenAt: now, media },
        },
      };

      return outcome(next, {
        broadcast: [
          meetPresenceMessage(next, roomId),
          {
            by: userId,
            kinds: message.kinds,
            requestId: message.requestId,
            type: 'participant.muted',
            userId: message.userId,
          },
        ],
      });
    }

    case 'participant.remove': {
      if (
        !canMeetRealtimeManageParticipants(token) ||
        targetsHostFromCoHost(state, token, message.userId)
      ) {
        return denied(state, 'permission_denied', message.requestId);
      }
      if (message.userId === userId) {
        return denied(state, 'cannot_remove_self', message.requestId);
      }
      // A co-host removes someone the room knows: seated, waiting or on the
      // approved list. Only the host blocks an id the room has never seen.
      if (
        token.role !== 'host' &&
        !state.presence[message.userId] &&
        !state.waiting[message.userId] &&
        !state.approved?.[message.userId]
      )
        return denied(state, 'participant_not_found', message.requestId);

      const approved = { ...state.approved };
      delete approved[message.userId];
      const accountId =
        state.presence[message.userId]?.accountId ??
        state.waiting[message.userId]?.accountId;
      if (accountId) delete approved[accountId];
      const removedPerson =
        state.presence[message.userId] ?? state.waiting[message.userId];
      const targetAccountId = accountId ?? message.userId;
      // Removal revokes the account, so every other device it has seated or
      // waiting leaves too and none keeps the account's room grants.
      const sameAccount = (person: { accountId?: string; userId: string }) =>
        person.userId !== message.userId &&
        person.userId !== userId &&
        (person.accountId ?? person.userId) === targetAccountId;
      const removedIds = [
        message.userId,
        ...Object.values(state.presence)
          .filter(sameAccount)
          .map((person) => person.userId),
        ...Object.values(state.waiting)
          .filter(sameAccount)
          .map((person) => person.userId),
      ];
      const uniqueRemovedIds = [...new Set(removedIds)];
      let current = blockAutoAdmission(
        { ...state, approved },
        targetAccountId,
        Date.parse(now)
      );
      let released = releaseParticipant(
        current,
        uniqueRemovedIds[0]!,
        roomId,
        now,
        classFeatures
      );
      const closedTracks = released.broadcast.filter(
        (frame) => frame.type === 'track.closed'
      );
      current = released.state;
      for (const extraId of uniqueRemovedIds.slice(1)) {
        released = releaseParticipant(
          current,
          extraId,
          roomId,
          now,
          classFeatures
        );
        closedTracks.push(
          ...released.broadcast.filter((frame) => frame.type === 'track.closed')
        );
        current = released.state;
      }
      const trailingBroadcast = released.broadcast.filter(
        (frame) => frame.type !== 'track.closed'
      );
      const removedAt = Date.parse(now);
      // Removal revokes the account's per-speaker upload grant.
      const nextState = revokeSelfCapture(
        recordRemovedGuest(
          released.state,
          targetAccountId,
          removedAt,
          !!removedPerson?.guest
        ),
        targetAccountId,
        removedAt
      );
      return {
        ...released,
        state: nextState,
        toManagers: [
          ...released.toManagers,
          approvedParticipantsMessage(nextState),
        ],
        broadcast: [
          ...closedTracks,
          ...trailingBroadcast,
          ...uniqueRemovedIds.map((removedId) => ({
            by: userId,
            ...(removedId === message.userId
              ? { requestId: message.requestId }
              : {}),
            type: 'participant.removed' as const,
            userId: removedId,
          })),
        ],
        disconnect: uniqueRemovedIds,
      };
    }

    case 'media.idle':
      return retireIdlePublication(state, token.userId, message.sessionId);

    case 'recording.state':
      return applyRecording(state, message, token, now);

    case 'classTimer.command':
      return denied(state, 'unavailable', message.requestId);

    case 'stream.state': {
      if (!hasMeetRealtimeScope(token, MEET_REALTIME_SCOPES.streamControl)) {
        return denied(state, 'permission_denied', message.requestId);
      }
      const next = { ...state, streamState: message.state };
      return outcome(next, {
        broadcast: [
          {
            requestId: message.requestId,
            state: message.state,
            type: 'stream.state',
          },
        ],
      });
    }

    default:
      return message.type.startsWith('sfu.')
        ? applySfuCommand(
            state,
            message as MeetRealtimeSfuClientMessage,
            token,
            canCloseSubscriptions
          )
        : outcome(state);
  }
}
