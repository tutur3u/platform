export const MEET_EVENT_DURATION_MS = 6 * 60 * 60_000;
export const MEET_EVENT_GUEST_LIMIT = 80;

export function activeMeetEvent(
  expiresAt: number | undefined,
  now = Date.now()
): number | undefined {
  return expiresAt && expiresAt > now ? expiresAt : undefined;
}

export function acceptsMeetGuestProof(
  event: number | undefined,
  proof: number | undefined,
  ordinarilyVerified: boolean | undefined
) {
  if (proof !== undefined) return proof === event;
  return event === undefined || ordinarilyVerified === true;
}

/**
 * A guest with neither an event proof nor a passed human check, such as one
 * whose network blocked Turnstile. It may wait in any lobby, an event lobby
 * included, but only a host's individual decision admits it: never automatic
 * or bulk event admission.
 */
export function isMeetHostAdmissionOnlyGuest(
  proof: number | undefined,
  ordinarilyVerified: boolean | undefined
) {
  return proof === undefined && ordinarilyVerified !== true;
}

/** Whether a guest may wait in the lobby: a stale event proof never does. */
export function acceptsMeetGuestLobby(
  event: number | undefined,
  proof: number | undefined,
  ordinarilyVerified: boolean | undefined
) {
  return (
    acceptsMeetGuestProof(event, proof, ordinarilyVerified) ||
    isMeetHostAdmissionOnlyGuest(proof, ordinarilyVerified)
  );
}
