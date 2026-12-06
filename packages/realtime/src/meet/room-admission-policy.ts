import { activeMeetEvent } from './event-admission';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { pruneRemovedGuests } from './room-removed-guests';

export function isEarlyClosedWaiter(
  state: MeetRoomSnapshot,
  proof: number | undefined,
  nowMs: number
) {
  return (
    proof !== undefined &&
    proof === activeMeetEvent(state.earlyClosedEventExpiresAt, nowMs)
  );
}

/**
 * Whether a signed-in person is admitted without waiting: the host turned on
 * automatic admission (or the token carries mutual verified @tuturuuu.com
 * trust), admission is open, and nobody removed or denied this account.
 * Guests are decided by `skipsLobbyAsVerifiedGuest`.
 */
export function skipsLobby(
  state: MeetRoomSnapshot,
  person:
    | string
    | Pick<MeetRealtimeTokenPayload, 'accountId' | 'trustedJoin' | 'userId'>
) {
  const accountId =
    typeof person === 'string' ? person : (person.accountId ?? person.userId);
  const trusted = typeof person !== 'string' && person.trustedJoin === true;
  return (
    (trusted || !!state.settings?.skipLobby) &&
    !state.settings?.admissionClosed &&
    !state.deniedAutoAdmission?.includes(accountId) &&
    (state.deniedAutoAdmission?.length ?? 0) < 256
  );
}

/**
 * Whether an anonymous guest skips the lobby under "Admit everyone": the host
 * allows guests and admits automatically, admission is open, the guest passed
 * a human check, and nobody removed or denied this guest. Unverified guests
 * always wait. While any guest removal ban is active the room pauses guest
 * auto-admit, because a removed guest can verify again under a new id.
 */
export function skipsLobbyAsVerifiedGuest(
  state: MeetRoomSnapshot,
  token: Pick<
    MeetRealtimeTokenPayload,
    'guest' | 'guestTurnstileVerified' | 'accountId' | 'userId'
  >,
  nowMs: number
) {
  const id = token.accountId ?? token.userId;
  return (
    !state.eventRoom &&
    !pruneRemovedGuests(state.removedGuests, nowMs) &&
    token.guest === true &&
    token.guestTurnstileVerified === true &&
    !!state.settings?.allowAnonymousGuests &&
    !!state.settings.skipLobby &&
    !state.settings.admissionClosed &&
    !state.deniedAutoAdmission?.includes(id) &&
    (state.deniedAutoAdmission?.length ?? 0) < 256
  );
}

/**
 * Whether the host removed or denied this account in this room. A full block
 * list stops recording new entries, so it counts as revoked for everyone.
 */
export function isRoomAccessRevoked(
  state: Pick<MeetRoomSnapshot, 'deniedAutoAdmission'>,
  accountId: string
) {
  const blocked = state.deniedAutoAdmission ?? [];
  return blocked.length >= 256 || blocked.includes(accountId);
}

/**
 * Records a removal or denial with its time, so only an admission made after
 * it can let the account back in. A repeated denial moves the time forward.
 */
export function blockAutoAdmission(
  state: MeetRoomSnapshot,
  id: string,
  nowMs: number
): MeetRoomSnapshot {
  const blocked = state.deniedAutoAdmission ?? [];
  const listed = blocked.includes(id);
  if (!listed && blocked.length >= 256) return state;
  return {
    ...state,
    deniedAutoAdmission: listed ? blocked : [...blocked, id],
    deniedAt: { ...state.deniedAt, [id]: nowMs },
  };
}

/**
 * Whether this account's remembered approval still grants entry and room
 * reads. Once the host removed or denied the account, only an approval from
 * an admission timed after that denial counts; an approval without a time, or
 * a denial without one, cannot be ordered and grants nothing. A denial deletes
 * the approvals it overrides, so a stamped approval that survives one sharing
 * its millisecond came from the admission that followed it.
 */
export function approvalGrantsAccess(
  state: Pick<
    MeetRoomSnapshot,
    'approved' | 'deniedAutoAdmission' | 'deniedAt'
  >,
  accountId: string
) {
  const entry = state.approved?.[accountId];
  if (!entry) return false;
  if (!isRoomAccessRevoked(state, accountId)) return true;
  if (entry.admittedAt === undefined) return false;
  if (!state.deniedAutoAdmission?.includes(accountId)) return true;
  const deniedAt = state.deniedAt?.[accountId];
  return deniedAt !== undefined && entry.admittedAt >= deniedAt;
}

/**
 * A moderator admitting an account whose denial carries no time dates that
 * denial to this admission, so the approval written with it can be ordered
 * after the denial while older approvals still cannot.
 */
export function timeUntimedDenial(
  state: MeetRoomSnapshot,
  accountId: string,
  nowMs: number
): Pick<MeetRoomSnapshot, 'deniedAt'> {
  return state.deniedAutoAdmission?.includes(accountId) &&
    state.deniedAt?.[accountId] === undefined
    ? { deniedAt: { ...state.deniedAt, [accountId]: nowMs } }
    : {};
}

/** Workspace membership counts until the host removes or denies the account. */
export function memberGrantsAccess(
  state: Pick<MeetRoomSnapshot, 'deniedAutoAdmission'>,
  accountId: string,
  scopes: readonly string[]
) {
  return (
    scopes.includes('meet:workspace-member') &&
    !isRoomAccessRevoked(state, accountId)
  );
}

/** Whether a device of this account is seated in the room. */
export function isSeated(
  state: Pick<MeetRoomSnapshot, 'presence'>,
  accountId: string
) {
  return Object.values(state.presence).some(
    (person) => (person.accountId ?? person.userId) === accountId
  );
}

/** Whether this account is seated and its seat still grants room access. */
export function seatedWithAccess(
  state: Pick<
    MeetRoomSnapshot,
    'approved' | 'deniedAutoAdmission' | 'deniedAt' | 'presence'
  >,
  accountId: string
) {
  return isSeated(state, accountId) && presenceGrantsAccess(state, accountId);
}

/**
 * Whether a seated device still holds room access. A device of a removed or
 * denied account counts only after an admission ordered after that denial;
 * a snapshot stored before denials revoked every device can still seat one.
 */
export function presenceGrantsAccess(
  state: Pick<
    MeetRoomSnapshot,
    'approved' | 'deniedAutoAdmission' | 'deniedAt'
  >,
  accountId: string
) {
  return (
    !state.deniedAutoAdmission?.includes(accountId) ||
    approvalGrantsAccess(state, accountId)
  );
}

/**
 * Drops remembered approvals and seated non-host devices that a later
 * removal or denial overrides, so a snapshot stored before admission times
 * existed cannot keep a grant beside the denial.
 */
export function dropRevokedApprovals<T extends MeetRoomSnapshot>(state: T): T {
  const approved = state.approved ?? {};
  const keptApprovals = Object.fromEntries(
    Object.entries(approved).filter(([accountId]) =>
      approvalGrantsAccess(state, accountId)
    )
  );
  const keptPresence = Object.fromEntries(
    Object.entries(state.presence).filter(
      ([, person]) =>
        person.role === 'host' ||
        presenceGrantsAccess(state, person.accountId ?? person.userId)
    )
  );
  if (
    Object.keys(keptApprovals).length === Object.keys(approved).length &&
    Object.keys(keptPresence).length === Object.keys(state.presence).length
  )
    return state;
  return {
    ...state,
    ...(state.approved ? { approved: keptApprovals } : {}),
    presence: keptPresence,
  };
}

export function qaWaitingExclusionFlags(
  token: Pick<
    MeetRealtimeTokenPayload,
    'qaTest' | 'excludeAnalytics' | 'excludeBilling'
  >
) {
  return {
    ...(token.excludeAnalytics || token.qaTest
      ? { excludeAnalytics: true as const }
      : {}),
    ...(token.excludeBilling || token.qaTest
      ? { excludeBilling: true as const }
      : {}),
  };
}
