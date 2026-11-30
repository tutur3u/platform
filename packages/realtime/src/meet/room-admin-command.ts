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
  message: { userId: string; admin: boolean; requestId?: string },
  now: string
): MeetRoomOutcome {
  const { requestId, userId, admin } = message;
  if (token.role !== 'host' || token.guest || !state.presence[token.userId])
    return denied(state, 'permission_denied', requestId);
  const person = state.presence[userId];
  if (!person) return denied(state, 'participant_not_found', requestId);
  if (person.role === 'host' || person.guest || person.external)
    return denied(state, 'permission_denied', requestId);
  const key = meetRoomAdminKey(person);
  const listed = state.roomAdmins?.includes(key) ?? false;
  if (listed === admin && !!person.roomAdmin === admin) return outcome(state);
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
    userId,
    admin,
    ...(requestId ? { requestId } : {}),
  };
  if (admin || !next.settings)
    return outcome(next, {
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
  return { ...settled, broadcast: [event, ...settled.broadcast] };
}
