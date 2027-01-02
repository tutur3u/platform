import type { HabitsService } from '../data/habits-api';
import { requestFailureOf } from '../data/workspace-requests';
import type { HabitCardSummary, HabitEntry } from '../logic/habits';
import { Store } from './store';

/** How many habits are read at once. */
const AT_ONCE = 4;
/** An entry moved to another day changes nothing that the list tells. */
const READ_AGAIN_MS = 5 * 60_000;

/** The person's own entries, by habit. A habit not read yet is missing. */
export type HabitEntries = ReadonlyMap<string, readonly HabitEntry[]>;

export interface HabitHistoryState {
  readonly entries: HabitEntries;
  /** True while some habit could not be read. */
  readonly failed: boolean;
}

interface Read {
  /** What the list said about the habit when this was read. */
  readonly mark: string;
  readonly at: number;
}

/**
 * Every day of the person's habits. It reads a habit again only when the list
 * shows that something in it changed. A habit that cannot be read keeps what it
 * had, and the next round tries again.
 */
export class HabitHistory extends Store<HabitHistoryState> {
  private readonly reads = new Map<string, Read>();
  /** Counts what this phone changed, by habit. */
  private readonly changes = new Map<string, number>();
  private run = new AbortController();

  constructor(
    private readonly workspaceId: string,
    private readonly api: HabitsService,
    private readonly now: () => number = Date.now
  ) {
    super({ entries: new Map(), failed: false });
  }

  readonly of = (habitId: string): readonly HabitEntry[] | undefined =>
    this.getSnapshot().entries.get(habitId);

  readonly dispose = (): void => this.run.abort();

  /** The next round reads every habit, whatever the list says. */
  readonly expire = (): void => this.reads.clear();

  readonly sync = async (cards: readonly HabitCardSummary[]): Promise<void> => {
    this.run.abort();
    const run = (this.run = new AbortController());
    const now = this.now();
    const ids = new Set(cards.map(({ tracker }) => tracker.id));
    const { entries } = this.getSnapshot();
    if ([...entries.keys()].some((id) => !ids.has(id))) {
      this.patch({
        entries: new Map([...entries].filter(([id]) => ids.has(id))),
      });
    }
    const due = cards.filter((card) => {
      const read = this.reads.get(card.tracker.id);
      return (
        !read ||
        read.mark !== markOf(card) ||
        Math.abs(now - read.at) > READ_AGAIN_MS
      );
    });
    let failed = false;
    const worker = async () => {
      for (let card = due.shift(); card; card = due.shift()) {
        const isRead = await this.read(card, run.signal);
        if (run.signal.aborted) return;
        failed ||= !isRead;
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (!run.signal.aborted) this.patch({ failed });
  };

  /** Forgets everything, for a person who may not see it any more. */
  readonly clear = (): void => {
    this.run.abort();
    this.reads.clear();
    this.patch({ entries: new Map(), failed: false });
  };

  /** What the server just confirmed. */
  readonly put = (entry: HabitEntry): void =>
    this.change(entry.trackerId, (entries) => [
      ...entries.filter(({ id }) => id !== entry.id),
      entry,
    ]);

  readonly drop = (habitId: string, entryId: string): void =>
    this.change(habitId, (entries) =>
      entries.filter(({ id }) => id !== entryId)
    );

  private change(
    habitId: string,
    next: (entries: readonly HabitEntry[]) => readonly HabitEntry[]
  ): void {
    this.changes.set(habitId, (this.changes.get(habitId) ?? 0) + 1);
    const entries = this.of(habitId);
    if (entries) this.show(habitId, next(entries));
  }

  private show(habitId: string, entries: readonly HabitEntry[]): void {
    this.patch({
      entries: new Map(this.getSnapshot().entries).set(habitId, entries),
    });
  }

  private patch(change: Partial<HabitHistoryState>): void {
    this.set({ ...this.getSnapshot(), ...change });
  }

  /** False when the server did not show it. */
  private async read(
    card: HabitCardSummary,
    signal: AbortSignal
  ): Promise<boolean> {
    const { id } = card.tracker;
    const before = this.changes.get(id);
    try {
      const entries = await this.api.ownEntries(this.workspaceId, id, signal);
      // An answer from before a change of this phone does not have it yet. The
      // list that follows the change leads to another read.
      if (signal.aborted || this.changes.get(id) !== before) return true;
      this.reads.set(id, { mark: markOf(card), at: this.now() });
      this.show(id, entries);
      return true;
    } catch (error) {
      // The list says what is wrong. Only a habit that is gone is forgotten.
      const failure = requestFailureOf(error, signal);
      if (failure !== 'gone' && failure !== 'forbidden') return false;
      const entries = new Map(this.getSnapshot().entries);
      if (entries.delete(id)) this.patch({ entries });
      return failure === 'gone';
    }
  }
}

const markOf = ({ tracker, currentMember }: HabitCardSummary): string =>
  JSON.stringify([
    tracker.updatedAt,
    currentMember?.total,
    currentMember?.entryCount,
    currentMember?.latestEntryId,
    currentMember?.latestEntryDate,
  ]);
