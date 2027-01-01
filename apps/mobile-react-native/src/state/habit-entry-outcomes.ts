import type { HabitEntryOutcome } from './habit-entry-controller';

/** The entry may still get through, or already has. */
export const WAITS: ReadonlySet<HabitEntryOutcome> = new Set([
  'offline',
  'unavailable',
  'unconfirmed',
  'rateLimited',
]);

/** Nothing was decided about the entry, so it stays where it is. */
export const UNDECIDED: ReadonlySet<HabitEntryOutcome> = new Set([
  'stopped',
  'signInAgain',
]);

/** Nothing was logged, and the same entry can still get through. */
export const TURNED_AWAY: ReadonlySet<HabitEntryOutcome> = new Set([
  'signInAgain',
  'rateLimited',
  'offline',
]);

/** These say nothing about the entry, which a round may have sent meanwhile. */
export const NOT_REFUSED: ReadonlySet<HabitEntryOutcome> = new Set([
  'securityCheck',
  'forbidden',
]);
