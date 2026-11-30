import type { MeetRealtimeTokenPayload } from './primitives';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetPresenceMessage,
} from './room';
import { MEET_ROOM_ADMIN_LIMIT, meetRoomAdminKey } from './room-admins';
import { applyMeetRoomSettings } from './room-controls';
import { denied, outcome } from './room-outcome';

/**
 * The meeting creator makes someone a room admin or removes them. Only the
 * host may change the role. A guest or the host can't be a target, and neither
 * can a co-host whose signed token grants the role. Removal turns the room's
 * media locks back on for that person at once.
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
    token.role !== 'host' ||
    token.guest ||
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
  if (
    person &&
    (person.role === 'host' ||
      person.guest ||
      person.external ||
      person.participantKind === 'guest')
  )
    return denied(state, 'permission_denied', requestId);
  const listed = state.roomAdmins?.includes(key) ?? false;
  if (listed === admin && (!person || !!person.roomAdmin === admin))
    return outcome(state);
  if (!admin && !listed) return denied(state, 'permission_denied', requestId);
  const roomAdmins = admin
    ? [...(state.roomAdmins ?? []), key]
    : (state.roomAdmins ?? []).filter((entry) => entry !== key);
  if (roomAdmins.length > MEET_ROOM_ADMIN_LIMIT)
    return denied(state, 'room_admin_limit_reached', requestId);
  const presence = { ...state.presence };
  for (const [id, entry] of Object.entries(state.presence)) {
    if (meetRoomAdminKey(entry) !== key) continue;
    const { roomAdmin: _drop, ...rest } = entry;
    presence[id] = admin ? { ...entry, roomAdmin: true } : rest;
  }
  const next: MeetRoomSnapshot = { ...state, roomAdmins, presence };
  const event = {
    type: 'participant.roomAdmin' as const,
    by: token.userId,
    ...(person ? { userId: person.userId } : {}),
    admin,
  };
  // Only the creator learns the grant key, which they need to remove an
  // absent admin; the room hears the change without account ids.
  const reply = [{ ...event, key, ...(requestId ? { requestId } : {}) }];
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
