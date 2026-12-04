/**
 * Room budget for Mira web searches. Every requester mention may ground on
 * Search, so each admitted mention counts; the room records it, so the limits
 * hold across Worker instances and restarts. Credits still pay for each
 * search the model runs.
 */
export const MIRA_SEARCH_LIMITS = {
  windowMs: 60 * 60 * 1000,
  perRoom: 120,
  perAccount: 30,
} as const;

export type MiraSearchState = {
  searches: Array<{ accountId: string; at: number }>;
};

/**
 * Admits one search for ACCOUNT_ID against the room and account budgets.
 * Returns the next state when admitted.
 */
export function admitMiraSearch(
  room: { miraSearch?: MiraSearchState },
  accountId: string,
  now: number
): { ok: true; state: MiraSearchState } | { ok: false } {
  const searches = (room.miraSearch?.searches ?? []).filter(
    (entry) =>
      Number.isFinite(entry.at) &&
      entry.at <= now &&
      now - entry.at < MIRA_SEARCH_LIMITS.windowMs
  );
  if (
    searches.length >= MIRA_SEARCH_LIMITS.perRoom ||
    searches.filter((entry) => entry.accountId === accountId).length >=
      MIRA_SEARCH_LIMITS.perAccount
  )
    return { ok: false };
  return {
    ok: true,
    state: { searches: [...searches, { accountId, at: now }] },
  };
}
