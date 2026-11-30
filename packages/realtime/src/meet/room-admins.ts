import type { MeetRealtimeTokenPayload } from './primitives';

/**
 * The room-admin scope. A signed token carries it for an explicit co-host (an
 * event room co-host or an integration co-host); the room grants it to the
 * people the meeting creator makes room admins.
 */
export const MEET_CLASS_COHOST_SCOPE = 'class:cohost';

/** Most room admins one meeting keeps. */
export const MEET_ROOM_ADMIN_LIMIT = 64;

type RoomAdminActor = {
  role: string;
  scopes?: readonly string[];
  guest?: boolean;
  /** Presence: a room admin who is not the host. */
  roomAdmin?: boolean;
};

/**
 * The single room-admin rule. The host (the meeting creator) is always a room
 * admin. Anyone else is one only when the creator granted it: the room-admin
 * scope the room adds to a granted person's token, or the matching presence
 * flag. Managing participants, or any workspace role, grants nothing here. A
 * guest never is a room admin. Media locks, admin views and activity controls
 * all check this.
 */
export function isMeetRoomAdmin(actor: RoomAdminActor) {
  if (actor.role === 'host') return true;
  if (actor.guest) return false;
  return !!actor.roomAdmin || !!actor.scopes?.includes(MEET_CLASS_COHOST_SCOPE);
}

/** The id the room stores an admin under: the account, else the device. */
export function meetRoomAdminKey(
  person: Pick<MeetRealtimeTokenPayload, 'userId' | 'accountId'>
) {
  return person.accountId ?? person.userId;
}

/** The presence flag for a joining room admin who is not the host. */
export function meetRoomAdminFlag(
  token: Pick<MeetRealtimeTokenPayload, 'role' | 'scopes' | 'guest'>
): { roomAdmin?: true } {
  return token.role !== 'host' && isMeetRoomAdmin(token)
    ? { roomAdmin: true }
    : {};
}

/**
 * The token a socket acts with: a person the creator made a room admin holds
 * the room-admin scope while they stay on the room's list, so removal takes
 * effect on their next frame.
 */
export function withMeetRoomAdmin<Token extends MeetRealtimeTokenPayload>(
  state: { roomAdmins?: readonly string[] },
  token: Token
): Token {
  if (
    token.role === 'host' ||
    token.guest ||
    token.participantKind === 'guest' ||
    token.scopes.includes(MEET_CLASS_COHOST_SCOPE) ||
    !state.roomAdmins?.includes(meetRoomAdminKey(token))
  )
    return token;
  return { ...token, scopes: [...token.scopes, MEET_CLASS_COHOST_SCOPE] };
}
