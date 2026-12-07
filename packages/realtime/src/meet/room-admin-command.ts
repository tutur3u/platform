import type { MeetRealtimeTokenPayload } from './primitives';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetPresenceMessage,
} from './room';
import {
  canReceiveMeetRoomAdmin,
  MEET_ROOM_ADMIN_LIMIT,
  meetRoomAdminKey,
} from './room-admins';
import { applyMeetRoomSettings } from './room-controls';
import { denied, outcome } from './room-outcome';

/**
 * Only the host appoints or removes co-hosts (this meeting-scoped role) for
 * signed-in attendees. Removal restores media locks immediately.
 */
export function applyRoomAdminCommand(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  message: {
    userId?: string;
    key?: string;
    admin: boolean;
    requestId?: string;
  },
  now: string
): MeetRoomOutcome {
  const { requestId, admin } = message;
  // Event rooms take their co-hosts from the room record (`co_host_ids`).
  if (
    state.ended ||
    token.guest ||
    token.role !== 'host' ||
    token.eventRoom ||
    !state.presence[token.userId]
  )
    return denied(state, 'permission_denied', requestId);
  const person = message.userId ? state.presence[message.userId] : undefined;
  const waiter =
    !person && !admin && message.userId
      ? state.waiting[message.userId]
      : undefined;
  const waiterKey = waiter ? meetRoomAdminKey(waiter) : undefined;
  // A stored grant can be revoked by its key while its holder is offline.
  const key = person
    ? meetRoomAdminKey(person)
    : !admin && message.key && state.roomAdmins?.includes(message.key)
      ? message.key
      : waiterKey && state.roomAdmins?.includes(waiterKey)
        ? waiterKey
        : undefined;
  if (!key) return denied(state, 'participant_not_found', requestId);
  if (person && (!person.accountId || !canReceiveMeetRoomAdmin(person)))
    return denied(state, 'permission_denied', requestId);
  if (waiter && !canReceiveMeetRoomAdmin(waiter))
    return denied(state, 'permission_denied', requestId);
  const listed = state.roomAdmins?.includes(key) ?? false;
  if (!admin && person?.roomAdmin && !listed)
    return denied(state, 'permission_denied', requestId);
  const event = {
    type: 'participant.roomAdmin' as const,
    by: token.userId,
    ...(person ? { userId: person.userId } : {}),
    admin,
  };
  // The host receives the key needed to revoke an offline grant.
  const reply = [{ ...event, key, ...(requestId ? { requestId } : {}) }];
  const matchesWaiting = (entry: (typeof state.waiting)[string]) =>
    canReceiveMeetRoomAdmin(entry) &&
    (entry.accountId === key ||
      entry.userId === key ||
      (message.userId !== undefined && entry.userId === message.userId));
  const hasWaitingUpdate = Object.values(state.waiting).some(
    (entry) =>
      matchesWaiting(entry) &&
      (admin
        ? !entry.roomAdmin || !entry.canManageParticipants
        : !!entry.roomAdmin || !!entry.canManageParticipants)
  );
  if (
    listed === admin &&
    (!person || !!person.roomAdmin === admin) &&
    !hasWaitingUpdate
  )
    return outcome(state, { reply });
  const roomAdmins = admin
    ? listed
      ? state.roomAdmins
      : [...(state.roomAdmins ?? []), key]
    : (state.roomAdmins ?? []).filter((entry) => entry !== key);
  if ((roomAdmins?.length ?? 0) > MEET_ROOM_ADMIN_LIMIT)
    return denied(state, 'room_admin_limit_reached', requestId);
  const presence = { ...state.presence };
  for (const [id, entry] of Object.entries(state.presence)) {
    if (entry.accountId !== key || !canReceiveMeetRoomAdmin(entry)) continue;
    const { roomAdmin: _drop, ...rest } = entry;
    presence[id] = admin ? { ...entry, roomAdmin: true } : rest;
  }
  const waiting = hasWaitingUpdate ? { ...state.waiting } : state.waiting;
  if (hasWaitingUpdate) {
    for (const [id, entry] of Object.entries(state.waiting)) {
      if (!matchesWaiting(entry)) continue;
      if (admin) {
        waiting[id] = {
          ...entry,
          roomAdmin: true,
          canManageParticipants: true,
        };
      } else {
        const {
          roomAdmin: _dropAdmin,
          canManageParticipants: _dropManage,
          ...rest
        } = entry;
        waiting[id] = rest;
      }
    }
  }
  const next: MeetRoomSnapshot = { ...state, roomAdmins, presence, waiting };
  if (admin || !next.settings)
    return outcome(next, {
      reply,
      broadcast: [event, meetPresenceMessage(next, token.roomId)],
    });
  // Removal mutes and retires whatever a lock now forbids, like a lock change.
  const settled = applyMeetRoomSettings(
    next,
    next.settings,
    token,
    now,
    undefined,
    state.presence
  );
  return {
    ...settled,
    reply: [...reply, ...settled.reply],
    broadcast: [event, ...settled.broadcast],
  };
}
