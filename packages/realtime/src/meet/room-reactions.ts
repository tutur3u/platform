/** One reaction, built-in or custom, per person per window. */
export const MEET_REACTION_COOLDOWN_MS = 1000;

type ReactionIdentity = {
  userId: string;
  accountId?: string;
};

/**
 * Whose reaction limit a token or presence spends: the server-signed identity
 * behind the connection, which is a signed-in account or a guest's signed
 * session, across all of its devices. A second device, or a rejoin under a new
 * device id, therefore shares that identity's limit.
 */
export function reactionActor(person: ReactionIdentity): string {
  return person.accountId ?? person.userId;
}

/**
 * The reaction limits left after `userId` leaves at `leftAt`. A limit outlives
 * the leave until its window ends, so leaving and rejoining cannot skip it;
 * spent limits of people no longer here are dropped so the map stays bounded.
 */
export function reactionLimitsAfterLeave(
  limits: Record<string, number> | undefined,
  presence: Record<string, ReactionIdentity>,
  userId: string,
  leftAt: string
): Record<string, number> {
  const left = Date.parse(leftAt);
  const here = new Set(
    Object.values(presence)
      .filter((person) => person.userId !== userId)
      .map(reactionActor)
  );
  return Object.fromEntries(
    Object.entries(limits ?? {}).filter(
      ([actor, at]) => left - at < MEET_REACTION_COOLDOWN_MS || here.has(actor)
    )
  );
}
