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
  participantKind?: string;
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
  // Checked first: no guest token is a room admin, whatever role it claims.
  if (isGuestActor(actor)) return false;
  if (actor.role === 'host') return true;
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
  token: Pick<
    MeetRealtimeTokenPayload,
    'role' | 'scopes' | 'guest' | 'participantKind'
  >
): { roomAdmin?: true } {
  return token.role !== 'host' && isMeetRoomAdmin(token)
    ? { roomAdmin: true }
    : {};
}

/** An anonymous guest or a signed-in person outside the workspace. */
function isGuestActor(actor: { guest?: boolean; participantKind?: string }) {
  return !!actor.guest || actor.participantKind === 'guest';
}

/**
 * The token the room acts with, on every socket frame, room-service call and
 * join. Outside event rooms the room-admin scope comes only from the room's
 * grant list: a signed scope is dropped unless the account is on it, so a
 * token minted before a revocation (or by an older rule) grants nothing, and
 * a person on the list holds the scope only while they stay there. An event
 * room token keeps the scope its room record (`co_host_ids`) signed.
 */
export function withMeetRoomAdmin<Token extends MeetRealtimeTokenPayload>(
  state: { roomAdmins?: readonly string[] },
  token: Token
): Token {
  if (token.role === 'host') return token;
  const signed = token.scopes.includes(MEET_CLASS_COHOST_SCOPE);
  const granted =
    !isGuestActor(token) &&
    (token.eventRoom
      ? signed
      : !!state.roomAdmins?.includes(meetRoomAdminKey(token)));
  if (granted === signed) return token;
  return {
    ...token,
    scopes: granted
      ? [...token.scopes, MEET_CLASS_COHOST_SCOPE]
      : token.scopes.filter((scope) => scope !== MEET_CLASS_COHOST_SCOPE),
  };
}

/** Whether the room currently grants an account the room-admin role. */
export function isMeetRoomAdminGranted(
  state: { roomAdmins?: readonly string[] },
  accountId: string | undefined
) {
  return !!accountId && !!state.roomAdmins?.includes(accountId);
}
