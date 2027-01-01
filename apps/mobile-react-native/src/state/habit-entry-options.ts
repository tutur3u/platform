import type { HabitsService } from '../data/habits-api';
import type { KeptEntryList, WaitingEntry } from '../data/kept-entries';
import type {
  HabitClock,
  HabitDetailResponse,
  HabitEntry,
} from '../logic/habits';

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
