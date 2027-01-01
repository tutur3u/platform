import type { HabitsService } from '../data/habits-api';
import type { KeptEntryList, WaitingEntry } from '../data/kept-entries';
import type { RequestFailure } from '../data/workspace-requests';
import type {
  HabitClock,
  HabitDetailResponse,
  HabitEntry,
} from '../logic/habits';
import type { LoadState } from './tasks-controller';

export type HabitEntryFailure =
  | RequestFailure
  /** The habit has one entry a day, and that day has another one. */
  | 'dayTaken'
  /** Another device changed what was to be deleted. */
  | 'entryChanged'
  /** The phone could not keep it. */
  | 'notKept';

/** What saving would replace. The person decides. */
export type HabitEntryConflict =
  /** The entry on the server is not the one the person started from. */
  | { readonly kind: 'changed'; readonly theirs: HabitEntry }
  /** The day may have an older entry that the server does not list. */
  | { readonly kind: 'maybe'; readonly theirs: null }
  /** The server has none any more, so saving would bring one back. */
  | { readonly kind: 'missing'; readonly theirs: null };

export interface HabitEntryFormState {
  readonly load: LoadState;
  readonly failure: HabitEntryFailure | null;
  readonly detail: HabitDetailResponse | null;
  /** The entry being changed; null for a new one. */
  readonly entry: HabitEntry | null;
  readonly total: number;
  readonly conflict: HabitEntryConflict | null;
}

/**
 * Saved, kept on the phone until the server confirms it, or why not. `conflict`
 * waits for `replaceTheirs`.
 */
export type HabitEntryOutcome = 'saved' | 'kept' | HabitEntryFailure;

export interface HabitEntryFormOptions {
  readonly workspaceId: string;
  readonly habitId: string;
  /** Null to log something new. */
  readonly entryId: string | null;
  /** The day a new entry is for. Null means today. */
  readonly day?: string | null;
  readonly userId: string;
  readonly api: HabitsService;
  readonly clock: () => HabitClock;
  readonly newId: () => string;
  /** Where a new entry stays until the server confirms it. */
  readonly kept?: KeptEntryList;
  /** A kept entry to send again, under its own key. */
  readonly resume?: WaitingEntry;
  /** The habit as last read, to log something while the phone is offline. */
  readonly known?: () => HabitDetailResponse | null;
  /** The server confirmed `entry`, which makes the person's total `total`. */
  readonly onSaved?: (entry: HabitEntry, total: number) => void;
  /** The server confirmed that `entry` is gone, which leaves `total`. */
  readonly onRemoved?: (entry: HabitEntry, total: number) => void;
}
