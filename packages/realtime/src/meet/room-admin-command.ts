import type { MeetRealtimeTokenPayload } from './primitives';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetPresenceMessage,
} from './room';
import {
  canReceiveMeetRoomAdmin,
  isMeetRoomAdminGranted,
  MEET_ROOM_ADMIN_LIMIT,
  meetRoomAdminKey,
} from './room-admins';
import { applyMeetRoomSettings } from './room-controls';
import { denied, outcome } from './room-outcome';

/**
 * The host and room admins can grant this meeting-scoped role to signed-in
 * attendees. The host revokes grants, restoring media locks immediately.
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
  const host = token.role === 'host';
  // Event rooms take their co-hosts from the room record (`co_host_ids`).
  if (
    state.ended ||
    token.guest ||
    (!host && (!admin || !isMeetRoomAdminGranted(state, token.accountId))) ||
    token.eventRoom ||
    !state.presence[token.userId]
  )
    return denied(state, 'permission_denied', requestId);
  const person = message.userId ? state.presence[message.userId] : undefined;
  // A stored grant can be revoked by its key while its holder is offline.
  const key = person
    ? meetRoomAdminKey(person)
    : !admin && message.key && state.roomAdmins?.includes(message.key)
      ? message.key
      : undefined;
  if (!key) return denied(state, 'participant_not_found', requestId);
  if (person && (!person.accountId || !canReceiveMeetRoomAdmin(person)))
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
  // Only the host receives the key needed to revoke an offline grant.
  const reply = [
    { ...event, ...(host ? { key } : {}), ...(requestId ? { requestId } : {}) },
  ];
  if (listed === admin && (!person || !!person.roomAdmin === admin))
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
  const next: MeetRoomSnapshot = { ...state, roomAdmins, presence };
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
