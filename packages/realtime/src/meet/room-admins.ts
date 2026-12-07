import type { MeetRealtimeTokenPayload } from './primitives';

/**
 * The room-admin scope. A signed token carries it for an explicit co-host (an
 * event room co-host or an integration co-host); the room grants it to the
 * people the host or a room admin grants the role to.
 */
export const MEET_CLASS_COHOST_SCOPE = 'class:cohost';

/**
 * `MEET_REALTIME_SCOPES.participantsManage`, repeated here because
 * `permissions.ts` imports this module.
 */
const MEET_PARTICIPANTS_MANAGE_SCOPE = 'participants:manage';

/** Most room admins one meeting keeps. */
export const MEET_ROOM_ADMIN_LIMIT = 64;

type RoomAdminActor = {
  role: string;
  scopes?: readonly string[];
  guest?: boolean;
  participantKind?: string;
  accountId?: string;
  /** Presence: a room admin who is not the host. */
  roomAdmin?: boolean;
};

/**
 * The single room-admin rule. The host (the meeting creator) is always a room
 * admin. Anyone else is one only with a grant: the room-admin
 * scope the room adds to a granted person's token, or the matching presence
 * flag. Managing participants, or any workspace role, grants nothing here. An
 * anonymous guest cannot be a room admin. Media locks, admin views and activity controls
 * all check this.
 */
export function isMeetRoomAdmin(actor: RoomAdminActor) {
  // Checked first: no guest token is a room admin, whatever role it claims.
  if (actor.guest) return false;
  // The Worker sets this presence flag. Account IDs may be omitted on the wire.
  if (actor.roomAdmin) return true;
  if (actor.participantKind === 'guest' && !actor.accountId) return false;
  if (actor.role === 'host') return true;
  return !!actor.scopes?.includes(MEET_CLASS_COHOST_SCOPE);
}

/** The id the room stores an admin under: the account, else the device. */
export function meetRoomAdminKey(
  person: Pick<MeetRealtimeTokenPayload, 'userId' | 'accountId'>
) {
  return person.accountId ?? person.userId;
}

/** Whether an attendee can receive a meeting-scoped admin grant. */
export function canReceiveMeetRoomAdmin(person: {
  guest?: boolean;
  role?: string;
}) {
  return !person.guest && person.role !== 'host';
}

/** The presence flag for a joining room admin who is not the host. */
export function meetRoomAdminFlag(
  token: Pick<
    MeetRealtimeTokenPayload,
    'role' | 'scopes' | 'guest' | 'participantKind' | 'accountId'
  >
): { roomAdmin?: true } {
  return token.role !== 'host' && isMeetRoomAdmin(token)
    ? { roomAdmin: true }
    : {};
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
  signedToken: Token
): Token {
  const token = withoutGuestHostClaim(signedToken);
  if (token.role === 'host') return token;
  const signed = token.scopes.includes(MEET_CLASS_COHOST_SCOPE);
  const granted =
    !token.guest &&
    (token.eventRoom
      ? signed && token.participantKind !== 'guest'
      : !!state.roomAdmins?.includes(meetRoomAdminKey(token)));
  if (granted === signed) return token;
  return {
    ...token,
    scopes: granted
      ? [...token.scopes, MEET_CLASS_COHOST_SCOPE]
      : token.scopes.filter((scope) => scope !== MEET_CLASS_COHOST_SCOPE),
  };
}

/**
 * The host is the meeting creator, a workspace member, so a guest token (an
 * anonymous guest or an attendee outside the workspace) is never the host,
 * whatever role it claims. Such a token acts as a speaker and drops the
 * host-only participant-management scope.
 */
function withoutGuestHostClaim<Token extends MeetRealtimeTokenPayload>(
  token: Token
): Token {
  if (!token.guest && token.participantKind !== 'guest') return token;
  const manages = token.scopes.includes(MEET_PARTICIPANTS_MANAGE_SCOPE);
  if (token.role !== 'host' && !manages) return token;
  return {
    ...token,
    role: token.role === 'host' ? 'speaker' : token.role,
    scopes: token.scopes.filter(
      (scope) => scope !== MEET_PARTICIPANTS_MANAGE_SCOPE
    ),
  };
}

/** Whether the room currently grants an account the room-admin role. */
export function isMeetRoomAdminGranted(
  state: { roomAdmins?: readonly string[] },
  accountId: string | undefined
) {
  return !!accountId && !!state.roomAdmins?.includes(accountId);
}

/**
 * Whether a co-host is acting on the host. Muting, removing, overriding media
 * for, or forgetting the admission of the host, or of any device on a host's
 * account or the room owner's account, stays with the host. Read from the
 * room's presence and lifecycle, so a token cannot claim the target's role.
 */
export function targetsHostFromCoHost(
  state: {
    presence: Readonly<
      Record<string, { role: string; accountId?: string } | undefined>
    >;
    waiting?: Readonly<Record<string, { accountId?: string } | undefined>>;
    lifecycle?: { ownerAccountId?: string };
  },
  token: Pick<MeetRealtimeTokenPayload, 'role'>,
  targetUserId: string
) {
  if (token.role === 'host') return false;
  const target = state.presence[targetUserId] ?? state.waiting?.[targetUserId];
  if (state.presence[targetUserId]?.role === 'host') return true;
  const account = target?.accountId ?? targetUserId;
  if (!account) return false;
  return (
    account === state.lifecycle?.ownerAccountId ||
    Object.values(state.presence).some(
      (person) => person?.role === 'host' && person.accountId === account
    )
  );
}
