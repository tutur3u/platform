import type { HabitEntryOutcome } from './habit-entry-options';
import type { PendingEntry } from './habit-entry-rules';

/** The entry may still get through, or already has. */
export const WAITS: ReadonlySet<HabitEntryOutcome> = new Set([
  'offline',
  'unavailable',
  'unconfirmed',
  'rateLimited',
]);

/** The server will not log it, so it is stopped or deleted next. */
export const REFUSALS: ReadonlySet<HabitEntryOutcome> = new Set([
  'refused',
  'forbidden',
  'gone',
]);

/** Nothing was decided about the entry, so it stays where it is. */
export const UNDECIDED: ReadonlySet<HabitEntryOutcome> = new Set([
  'stopped',
  'signInAgain',
]);

/** Nothing was logged, and the same entry can still get through. */
const TURNED_AWAY: ReadonlySet<HabitEntryOutcome> = new Set([
  'signInAgain',
  'rateLimited',
  'offline',
]);

/** These say nothing about the entry, which a round may have sent meanwhile. */
const NOT_REFUSED: ReadonlySet<HabitEntryOutcome> = new Set([
  'securityCheck',
  'forbidden',
]);

/**
 * What is left to repeat of `now` after its first request failed. `before` is
 * the entry as it was then. While the phone keeps it, a later save must use its
 * key again.
 */
export function afterFailure(
  now: PendingEntry | null,
  before: PendingEntry,
  failure: HabitEntryOutcome,
  isKept: boolean
): PendingEntry | null {
  const mayBeSent = isKept || before.turnedAway;
  if (
    (mayBeSent && NOT_REFUSED.has(failure)) ||
    (isKept && TURNED_AWAY.has(failure))
  ) {
    return { ...before, sent: true, turnedAway: true };
  }
  const mayHaveIt =
    failure === 'unconfirmed' ||
    (isKept && (WAITS.has(failure) || UNDECIDED.has(failure)));
  return mayHaveIt ? now : null;
}
