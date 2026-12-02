import { liveMeetBoardKey, type MeetRealtimePresence } from './primitives';

type Presence = Record<string, MeetRealtimePresence>;
type VerifiedClaim = { key: string; exp: number };

/** Server time in epoch seconds, the unit board claims expire in. */
export const epochSeconds = (now: number | string = Date.now()) =>
  Math.floor((typeof now === 'string' ? Date.parse(now) : now) / 1000);

/**
 * Presence without the board keys whose claims have lapsed. The room sweeps
 * them on updates and filters every snapshot and delta it sends, so no client
 * sees a lapsed key whatever its own clock says. Returns the same map when
 * nothing expired.
 */
export function dropExpiredBoardKeys(presence: Presence, nowSeconds: number) {
  let swept: Presence | undefined;
  for (const [id, person] of Object.entries(presence)) {
    if (person.activeBoardKey === undefined) continue;
    if (liveMeetBoardKey(person, nowSeconds)) continue;
    const {
      activeBoardKey: _key,
      activeBoardExpiresAt: _expiresAt,
      ...rest
    } = person;
    swept ??= { ...presence };
    swept[id] = rest;
  }
  return swept ?? presence;
}

/**
 * Sets or clears the sender's board from a presence update. Only a claim the
 * runtime verified names a board; any other claim clears it, so nobody can
 * say they are on a board they never joined. Moving to another activity
 * clears it too, so a rate-limited separate clear never leaves it behind.
 */
export function applyBoardClaim(
  person: MeetRealtimePresence,
  update: {
    activeActivityId?: string | null;
    activeBoardClaim?: string | null;
  },
  verify: (() => VerifiedClaim | null) | undefined
) {
  const leftBoard =
    update.activeActivityId !== undefined &&
    update.activeActivityId !== 'board';
  const verified =
    typeof update.activeBoardClaim === 'string'
      ? (verify?.() ?? null)
      : update.activeBoardClaim === undefined && leftBoard
        ? null
        : update.activeBoardClaim;
  if (verified === null) {
    delete person.activeBoardKey;
    delete person.activeBoardExpiresAt;
  } else if (verified !== undefined) {
    person.activeBoardKey = verified.key;
    person.activeBoardExpiresAt = verified.exp;
  }
}
