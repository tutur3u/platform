/**
 * Lobby decisions: admitting or denying one waiting person or everyone, and
 * admitting people waiting when automatic admission turns on. The host and
 * co-hosts decide (`canMeetRealtimeManageParticipants`).
 */
import {
  acceptsMeetGuestProof,
  activeMeetEvent,
  isMeetHostAdmissionOnlyGuest,
} from './event-admission';
import { attendancePatch, openAttendanceInterval } from './attendance-ledger';
import { type MeetClassFeatures, meetClassFeatures } from './class-features';
import { classTimerServerMessage, presentClassTimer } from './class-timer';
import type { MeetRealtimeClientMessage } from './messages';
import { canMeetRealtimeManageParticipants } from './permissions';
import { isMeetRoomAdminGranted, targetsHostFromCoHost } from './room-admins';
import { roomChatVisibleTo, stampChatFirstJoin } from './room-chat-history';
import type {
  MeetRealtimePresence,
  MeetRealtimeTokenPayload,
} from './primitives';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetAdmissionPendingMessage,
  meetPresenceMessage,
  remoteMeetTracks,
} from './room';
import { roomCapacityError, startRoomBudget } from './room-budget';
import {
  approvedParticipantsMessage,
  rememberAdmission,
} from './room-controls';
import { roomJoinSettingsDirect } from './room-activities';
import { stripLegacyGuestSuffix } from './room-display-name';
import { dropWorkspaceMember } from './room-workspace-members';
import {
  isEarlyClosedWaiter,
  skipsLobby,
  skipsLobbyAsVerifiedGuest,
  timeUntimedDenial,
} from './room-admission-policy';
import { denyLobbyAccount } from './room-account-revocation';
import { denied, outcome } from './room-outcome';
import { isGuestRemovalBlocked } from './room-removed-guests';
import { recordingMessage } from './room-recording';
import { sameRoomAudioAdmissionDirect } from './room-same-room-audio';
import { transcriptionAnnouncements } from './transcription';

function dropInvalidEventWaiter(
  state: MeetRoomSnapshot,
  userId: string,
  requestId?: string
) {
  const waiting = { ...state.waiting };
  delete waiting[userId];
  const next = { ...state, waiting };
  return outcome(next, {
    ...denied(next, 'permission_denied', requestId),
    toManagers: [meetAdmissionPendingMessage(next)],
    disconnect: [userId],
  });
}

function decideParticipant(
  state: MeetRoomSnapshot,
  targetId: string,
  admit: boolean,
  token: MeetRealtimeTokenPayload,
  now: string,
  requestId?: string,
  features: MeetClassFeatures = meetClassFeatures(),
  individuallySelected = false
): MeetRoomOutcome {
  const { userId, roomId } = token;
  const pending = state.waiting[targetId];
  if (!pending) {
    return denied(state, 'participant_not_waiting', requestId);
  }

  const nowMs = Date.parse(now);
  const accountId = pending.accountId ?? targetId;
  const event = activeMeetEvent(state.settings?.eventModeExpiresAt, nowMs);
  const canAdmitEarlyClosedWaiter =
    individuallySelected &&
    !event &&
    isEarlyClosedWaiter(state, pending.eventProof, nowMs) &&
    !isGuestRemovalBlocked(state, accountId, nowMs).blocked;
  const hostAdmissionOnly =
    !!pending.guest &&
    isMeetHostAdmissionOnlyGuest(pending.eventProof, pending.verified);
  if (
    admit &&
    !canAdmitEarlyClosedWaiter &&
    !(individuallySelected && hostAdmissionOnly) &&
    pending.guest &&
    !acceptsMeetGuestProof(event, pending.eventProof, pending.verified)
  )
    return dropInvalidEventWaiter(state, targetId, requestId);
  const waiting = { ...state.waiting };
  delete waiting[targetId];

  if (!admit) {
    if (targetsHostFromCoHost(state, token, targetId))
      return denied(state, 'permission_denied', requestId);
    return denyLobbyAccount(state, accountId, {
      bansGuest: !!pending.guest && !!state.settings?.skipLobby,
      decidedBy: userId,
      roomId,
      now,
      features,
    });
  }

  if (state.budget) state = startRoomBudget(state, token, nowMs);
  const role = pending.role;
  if (!role) return denied(state, 'awaiting_admission', requestId);
  const capacityError = roomCapacityError(state, token, targetId, role);
  if (capacityError) return denied(state, capacityError);
  state = startRoomBudget(state, token, nowMs);
  const admittedKind =
    pending.participantKind ?? (pending.guest ? 'guest' : 'member');
  const roomAdmin =
    !pending.guest &&
    (state.eventRoom
      ? !!pending.roomAdmin
      : isMeetRoomAdminGranted(state, accountId));
  const canManageParticipants =
    roomAdmin ||
    (!pending.guest && !pending.roomAdmin && !!pending.canManageParticipants);
  const person: MeetRealtimePresence = {
    ...(canManageParticipants ? { canManageParticipants: true } : {}),
    ...(roomAdmin ? { roomAdmin: true as const } : {}),
    ...(pending.participantKind === 'guest'
      ? { participantKind: 'guest' as const }
      : {}),
    ...(pending.guest ? { guest: true as const } : {}),
    ...(pending.external ? { external: true as const } : {}),
    accountId: pending.accountId,
    avatarUrl: pending.avatarUrl,
    displayName: stripLegacyGuestSuffix(pending.displayName),
    joinedAt: now,
    lastSeenAt: now,
    media: { audioEnabled: false, screenEnabled: false, videoEnabled: false },
    nonClassMedia: pending.nonClassMedia,
    role,
    userId: targetId,
  };
  const attendance =
    features.attendance && !pending.excludeAnalytics
      ? openAttendanceInterval(state.attendance, {
          deviceUserId: targetId,
          kind: admittedKind,
          displayName: stripLegacyGuestSuffix(pending.displayName),
          joinedAt: now,
          ...(admittedKind === 'member'
            ? { userId: accountId }
            : { guestId: accountId }),
        })
      : undefined;
  const next: MeetRoomSnapshot = {
    ...state,
    ...(attendance ? attendancePatch(state, attendance) : {}),
    presence: {
      ...state.presence,
      [targetId]: person,
    },
    workspaceMembers: dropWorkspaceMember(state, targetId),
    waiting,
    ...timeUntimedDenial(state, accountId, nowMs),
    usage:
      state.usage && !pending.excludeBilling && !pending.excludeAnalytics
        ? {
            ...state.usage,
            devices:
              Object.keys(state.usage.devices).length < 4096
                ? { ...state.usage.devices, [targetId]: true }
                : state.usage.devices,
            limitedReports:
              (state.usage.limitedReports ?? 0) +
              (Object.keys(state.usage.devices).length >= 4096 &&
              !state.usage.devices[targetId]
                ? 1
                : 0),
          }
        : state.usage,
    chatHistory: stampChatFirstJoin(state, person, nowMs),
    approved: rememberAdmission(state, person, undefined, {
      eventProof: pending.eventProof,
      admissionEventExpiresAt: pending.guest
        ? (event ?? pending.eventProof)
        : undefined,
      admittedAt: nowMs,
    }),
  };

  return outcome(next, {
    broadcast: [meetPresenceMessage(next, roomId)],
    direct: [
      {
        message: {
          admitted: true,
          roomExpiresAt:
            next.budget?.expiresAt !== undefined
              ? new Date(next.budget.expiresAt).toISOString()
              : undefined,
          decidedBy: userId,
          ...(role === 'viewer' ? { role } : {}),
          type: 'admission.result',
        },
        userId: targetId,
      },
      ...roomJoinSettingsDirect(next, targetId, now),
      ...(features.timer
        ? [
            {
              userId: targetId,
              message: classTimerServerMessage(
                presentClassTimer(next.classTimer, now),
                now
              ),
            },
          ]
        : []),
      ...sameRoomAudioAdmissionDirect(next, targetId, features.sameRoomAudio),
      ...(next.quizArena
        ? [
            {
              userId: targetId,
              message: {
                type: 'quizArena.changed' as const,
                active: next.quizArena.phase !== 'ended',
              },
            },
          ]
        : []),
      { userId: targetId, message: recordingMessage(next) },
      ...transcriptionAnnouncements(next, targetId).map((message) => ({
        userId: pending.userId,
        message,
      })),
      ...roomChatVisibleTo(next, person).map((entry) => ({
        userId: targetId,
        message: { ...entry, replayed: true },
      })),
      ...remoteMeetTracks(next, targetId).map((track) => ({
        userId: targetId,
        message: {
          type: 'track.published' as const,
          sessionId: track.sessionId,
          tracks: [track],
          userId: track.userId,
        },
      })),
    ],
    toManagers: [
      meetAdmissionPendingMessage(next),
      approvedParticipantsMessage(next),
    ],
  });
}

export function decideRoomAdmission(
  state: MeetRoomSnapshot,
  message: Extract<
    MeetRealtimeClientMessage,
    { type: 'admission.decide' | 'admission.decideAll' }
  >,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: MeetClassFeatures = meetClassFeatures()
): MeetRoomOutcome {
  const event = activeMeetEvent(
    state.settings?.eventModeExpiresAt,
    Date.parse(now)
  );
  // During an event only the host admits everyone waiting, and only after
  // confirming that event; co-hosts admit one person at a time.
  if (
    (event &&
      message.type === 'admission.decideAll' &&
      message.admit &&
      (token.role !== 'host' ||
        message.confirmedEventExpiresAt !== event)) ||
    !canMeetRealtimeManageParticipants(token) ||
    (message.type === 'admission.decideAll' && !state.presence[token.userId])
  )
    return denied(state, 'permission_denied', message.requestId);
  if (message.type === 'admission.decide')
    return decideParticipant(
      state,
      message.userId,
      message.admit,
      token,
      now,
      message.requestId,
      features,
      true
    );

  const result = outcome(state);
  let decided = 0;
  const waiting = Object.values(state.waiting).sort((a, b) =>
    a.requestedAt.localeCompare(b.requestedAt)
  );
  for (const person of waiting) {
    if (
      message.admit &&
      !event &&
      isEarlyClosedWaiter(state, person.eventProof, Date.parse(now))
    )
      continue;
    // Bulk admission never seats a guest without a proof or passed check;
    // it keeps waiting for an individual decision in every room.
    if (
      message.admit &&
      person.guest &&
      isMeetHostAdmissionOnlyGuest(person.eventProof, person.verified)
    )
      continue;
    const next = decideParticipant(
      result.state,
      person.userId,
      message.admit,
      token,
      now,
      undefined,
      features
    );
    if (next.reply.length) {
      result.state = next.state;
      result.disconnect.push(...next.disconnect);
      continue;
    }
    // A denial clears every waiting device of the account; count each one.
    const cleared =
      Object.keys(result.state.waiting).length -
      Object.keys(next.state.waiting).length;
    result.state = next.state;
    result.broadcast.push(...next.broadcast);
    result.direct.push(...next.direct);
    result.disconnect.push(...next.disconnect);
    decided += message.admit ? 1 : Math.max(1, cleared);
  }
  result.reply.push({
    type: 'admission.bulkResult',
    requestId: message.requestId,
    admitted: message.admit ? decided : 0,
    denied: message.admit ? 0 : decided,
    remaining: Object.keys(result.state.waiting).length,
  });
  if (event && message.admit && decided > 0) {
    result.state = {
      ...result.state,
      eventAdmissionAudit: [
        ...(result.state.eventAdmissionAudit ?? []).slice(-255),
        {
          action: 'admit_all_waiting',
          roomId: token.roomId,
          meetingId: token.meetingId,
          wsId: token.wsId,
          actorId: token.accountId ?? token.userId,
          at: now,
          expiresAt: event,
          admitted: decided,
        },
      ],
    };
  }
  if (decided || result.disconnect.length) {
    if (message.admit && decided)
      result.broadcast.push(meetPresenceMessage(result.state, token.roomId));
    result.toManagers.push(meetAdmissionPendingMessage(result.state));
    result.toManagers.push(approvedParticipantsMessage(result.state));
  }
  return result;
}

/**
 * Admits the signed-in people and verified guests already waiting, oldest
 * first, once automatic
 * admission turns on. `result` is the outcome that turned it on; what each
 * admission would send is merged into it. People the room cannot seat yet stay
 * waiting for a manual decision.
 */
export function admitWaitingSignedIn(
  result: MeetRoomOutcome,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: MeetClassFeatures = meetClassFeatures()
): MeetRoomOutcome {
  const nowMs = Date.parse(now);
  const waiting = Object.values(result.state.waiting)
    .filter((person) =>
      person.guest
        ? skipsLobbyAsVerifiedGuest(
            result.state,
            {
              guest: true,
              ...(person.verified ? { guestTurnstileVerified: true } : {}),
              accountId: person.accountId,
              userId: person.userId,
            },
            nowMs
          )
        : skipsLobby(result.state, person)
    )
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  let admitted = 0;
  const merged = { ...result };
  for (const person of waiting) {
    const next = decideParticipant(
      merged.state,
      person.userId,
      true,
      token,
      now,
      undefined,
      features
    );
    if (next.reply.length) continue;
    merged.state = next.state;
    merged.broadcast = [...merged.broadcast, ...next.broadcast];
    merged.direct = [...merged.direct, ...next.direct];
    merged.disconnect = [...merged.disconnect, ...next.disconnect];
    merged.toManagers = [...merged.toManagers, ...next.toManagers];
    admitted++;
  }
  return admitted ? merged : result;
}
