import { roomJoinCapacityReached } from './event-room-controls';
import { acceptsMeetGuestLobby, activeMeetEvent } from './event-admission';
import {
  attendanceIdentity,
  attendancePatch,
  openAttendanceInterval,
  renameOpenAttendance,
} from './attendance-ledger';
import { type MeetClassFeatures, meetClassFeatures } from './class-features';
import {
  canMeetRealtimeManageParticipants,
  clampMeetMedia,
  meetNonClassMedia,
} from './permissions';
import { meetRoomAdminFlag } from './room-admins';
import { roomChatVisibleTo, stampChatFirstJoin } from './room-chat-history';
import type { MeetRealtimeTokenPayload } from './primitives';
import {
  createMeetPresence,
  getMeetDisplayName,
  isMeetExternalParticipant,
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
  startRoomBudget,
} from './room-budget';
import {
  approvedParticipantsMessage,
  rememberAdmission,
} from './room-controls';
import { roomJoinSettings } from './room-activities';
import { lobbyDisplayName, stripLegacyGuestSuffix } from './room-display-name';
import { recordWorkspaceMember } from './room-workspace-members';
import {
  hasMeetMediaContextConflict,
  resolveMeetRoomMediaRole,
} from './room-media-role';
import {
  blockAutoAdmission,
  approvalGrantsAccess,
  isRoomAccessRevoked,
  qaWaitingExclusionFlags,
  skipsLobby,
  skipsLobbyAsVerifiedGuest,
} from './room-admission-policy';
import { buildReady } from './room-admission-ready';
import { denied, outcome } from './room-outcome';
import { isGuestRemovalBlocked } from './room-removed-guests';
import { recordingMessage } from './room-recording';
import { transcriptionAnnouncements } from './transcription';
export { blockAutoAdmission, skipsLobby, skipsLobbyAsVerifiedGuest };
export {
  admitWaitingSignedIn,
  decideRoomAdmission,
} from './room-admission-decide';

export function admitOrHold(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: MeetClassFeatures = meetClassFeatures()
): MeetRoomOutcome {
  state = accountRoomTime(state, Date.parse(now));
  if (state.budget) state = startRoomBudget(state, token, Date.parse(now));
  const expired = expireRoomBudget(state, Date.parse(now), features);
  if (expired) return expired;
  if (hasMeetMediaContextConflict(state, token))
    return denied(state, 'room_mode_conflict');
  token = resolveMeetRoomMediaRole(state, token);
  if (state.ended)
    return outcome(state, {
      reply: [{ type: 'room.ended' }],
      disconnect: [token.userId],
    });
  if (token.guest) {
    const removed = isGuestRemovalBlocked(
      state,
      token.accountId ?? token.userId,
      Date.parse(now)
    );
    if (removed.blocked)
      return outcome(state, {
        reply: [{ type: 'error', error: 'guest_removed' }],
        disconnect: [token.userId],
      });
  }
  const event = activeMeetEvent(
    state.settings?.eventModeExpiresAt,
    Date.parse(now)
  );
  // A guest without any proof still reaches the lobby, flagged unverified,
  // where only a host's individual decision admits it.
  if (
    token.guest &&
    !acceptsMeetGuestLobby(
      event,
      token.guestEventProof,
      token.guestTurnstileVerified
    )
  )
    return outcome(state, {
      reply: [{ type: 'error', error: 'permission_denied' }],
      disconnect: [token.userId],
    });
  const accountId = token.accountId ?? token.userId;
  const approved = approvalGrantsAccess(state, accountId)
    ? state.approved?.[accountId]
    : undefined;
  const approvalEvent =
    approved?.admissionEventExpiresAt ?? approved?.eventProof;
  const matchesApproval =
    approved !== undefined &&
    (!token.guest ||
      (approvalEvent === event &&
        approved.eventProof === token.guestEventProof));
  let released: MeetRoomOutcome | undefined;
  if (
    token.guest &&
    state.presence[token.userId] &&
    !matchesApproval &&
    (approvalEvent !== undefined || event !== undefined)
  )
    released = releaseParticipant(
      state,
      token.userId,
      token.roomId,
      now,
      features
    );

  if (roomJoinCapacityReached(state, token, event))
    return outcome(state, {
      reply: [{ type: 'error', error: 'participant_limit_reached' }],
      disconnect: [token.userId],
    });
  if (released) state = released.state;
  if (
    !canMeetRealtimeManageParticipants(token) &&
    state.settings?.admissionClosed &&
    (state.budget?.maxParticipants !== undefined ||
      token.limits.maxParticipants !== undefined) &&
    !state.presence[token.userId]
  )
    return outcome(state, {
      reply: [{ type: 'error', error: 'admission_closed' }],
      broadcast: released?.broadcast ?? [],
      disconnect: [token.userId],
    });
  // A removed or denied account waits for a moderator even with an open
  // token, so rejoining cannot restore its grants on its own.
  if (
    (token.guest ||
      token.admission === 'lobby' ||
      (token.role !== 'host' && isRoomAccessRevoked(state, accountId))) &&
    !state.presence[token.userId] &&
    !matchesApproval &&
    !(!token.guest && skipsLobby(state, token)) &&
    !skipsLobbyAsVerifiedGuest(state, token, Date.parse(now))
  ) {
    if (
      Object.keys(state.waiting).length >= 104 &&
      !state.waiting[token.userId]
    )
      return outcome(state, {
        reply: [{ type: 'error', error: 'participant_limit_reached' }],
        broadcast: released?.broadcast ?? [],
        disconnect: [token.userId],
      });
    const next: MeetRoomSnapshot = {
      ...state,
      waiting: {
        ...state.waiting,
        [token.userId]: {
          ...(canMeetRealtimeManageParticipants(token)
            ? { canManageParticipants: true }
            : {}),
          ...meetRoomAdminFlag(token),
          ...(token.guest ? { guest: true as const } : {}),
          ...(isMeetExternalParticipant(token)
            ? { external: true as const }
            : {}),
          // Manual admission can be required even with a browser proof.
          ...(token.guest && !token.guestTurnstileVerified
            ? { unverified: true as const }
            : {}),
          // Positive proof for bulk admission: entries written before this
          // flag existed lack it and so wait for a manual decision.
          ...(token.guestEventProof
            ? { eventProof: token.guestEventProof }
            : {}),
          ...(token.guest && token.guestTurnstileVerified
            ? { verified: true as const }
            : {}),
          ...qaWaitingExclusionFlags(token),
          ...(token.participantKind
            ? { participantKind: token.participantKind }
            : {}),
          accountId: token.accountId,
          avatarUrl: token.avatarUrl,
          displayName: lobbyDisplayName(getMeetDisplayName(token)),
          role: token.role === 'viewer' ? 'viewer' : 'speaker',
          nonClassMedia: meetNonClassMedia(token),
          requestedAt: now,
          userId: token.userId,
        },
      },
    };

    return outcome(next, {
      reply: [buildReady(next, token, 'waiting', now, features)],
      broadcast: released?.broadcast ?? [],
      toManagers: [meetAdmissionPendingMessage(next)],
    });
  }

  const capacityError = roomCapacityError(state, token);
  if (capacityError)
    return outcome(state, {
      reply: [{ type: 'error', error: capacityError }],
      disconnect: [token.userId],
    });
  state = startRoomBudget(state, token, Date.parse(now));
  const previous = state.presence[token.userId];
  const person = createMeetPresence(token, now, previous?.media);
  if (previous) person.joinedAt = previous.joinedAt;
  person.media = clampMeetMedia(state.settings, person, person.media);
  if (token.admission === 'lobby') {
    person.displayName = stripLegacyGuestSuffix(
      previous?.displayName ??
        state.approved?.[token.accountId ?? token.userId]?.displayName ??
        person.displayName
    );
  }
  const waiting = { ...state.waiting };
  delete waiting[token.userId];
  const attendance =
    features.attendance && !token.excludeAnalytics && !token.qaTest
      ? previous
        ? renameOpenAttendance(
            state.attendance,
            token.userId,
            person.displayName
          )
        : openAttendanceInterval(state.attendance, {
            deviceUserId: token.userId,
            joinedAt: person.joinedAt,
            ...attendanceIdentity({
              ...token,
              displayName: person.displayName,
            }),
          })
      : undefined;
  const next: MeetRoomSnapshot = {
    ...state,
    ...(attendance ? attendancePatch(state, attendance) : {}),
    waiting,
    chatHistory: stampChatFirstJoin(state, token, Date.parse(now)),
    approved: rememberAdmission(state, person, undefined, {
      eventProof: token.guestEventProof,
      admissionEventExpiresAt: token.guest ? event : undefined,
      admittedAt: Date.parse(now),
    }),
    presence: {
      ...state.presence,
      [token.userId]: person,
    },
    workspaceMembers: recordWorkspaceMember(state, token),
  };

  return outcome(next, {
    broadcast: [
      ...(released?.broadcast ?? []),
      meetPresenceMessage(next, token.roomId),
    ],
    toManagers: [
      approvedParticipantsMessage(next),
      ...(state.waiting[token.userId]
        ? [meetAdmissionPendingMessage(next)]
        : []),
    ],
    reply: [
      {
        ...buildReady(next, token, 'admitted', now, features),
        resumed: !!previous,
      },
      ...roomJoinSettings(next, now),
      ...(next.quizArena
        ? [
            {
              type: 'quizArena.changed' as const,
              active: next.quizArena.phase !== 'ended',
            },
          ]
        : []),
      recordingMessage(next),
      ...transcriptionAnnouncements(next, token.userId),
      ...roomChatVisibleTo(next, token).map((entry) => ({
        ...entry,
        replayed: true,
      })),
      ...(canMeetRealtimeManageParticipants(token)
        ? [approvedParticipantsMessage(next)]
        : []),
      ...(canMeetRealtimeManageParticipants(token)
        ? [meetAdmissionPendingMessage(next)]
        : []),
    ],
  });
}
