import type {
  KeptEntryList,
  StoppedEntry,
  WaitingEntry,
} from '../data/kept-entries';
import type { HabitEntryOutcome } from './habit-entry-controller';

/** An answer that sending again by itself would not change. */
const STOPS: Partial<Record<HabitEntryOutcome, StoppedEntry>> = {
  conflict: 'changed',
  dayTaken: 'changed',
  gone: 'gone',
  refused: 'refused',
  forbidden: 'refused',
};

/** An answer about one entry alone. Anything else holds for the next as well. */
const GOES_ON: ReadonlySet<HabitEntryOutcome> = new Set([
  'saved',
  'unconfirmed',
]);

/** One habit that cannot be read must not hold back the others. */
const HABIT_ONLY: ReadonlySet<HabitEntryOutcome> = new Set([
  'unavailable',
  'malformed',
]);
/** With this many of them it is the server, and the rest waits. */
const MOST_FAILED = 3;

/** Sends the kept entries one after the other, oldest first. */
export class WaitingEntries {
  private shown: readonly WaitingEntry[] = [];
  private running: Promise<HabitEntryOutcome | null> | null = null;

  constructor(
    private readonly kept: KeptEntryList,
    private readonly send: (entry: WaitingEntry) => Promise<HabitEntryOutcome>,
    private readonly changed: (entries: readonly WaitingEntry[]) => void
  ) {}

  /** Shows what is kept now, or was last, while the phone cannot read it. */
  readonly show = async (): Promise<readonly WaitingEntry[]> => {
    this.shown = await this.kept.read().catch(() => this.shown);
    this.changed(this.shown);
    return this.shown;
  };

  /** Takes one off the list that is confirmed or deleted. */
  readonly hide = (key: string): void => {
    this.shown = this.shown.filter((entry) => entry.key !== key);
    this.changed(this.shown);
  };

  /** Resolves once no round is under way. */
  readonly idle = async (): Promise<void> => {
    await this.running?.catch(() => {});
  };

  /**
   * `skip` names habits that are being logged right now. The outcome is what
   * ended it early, or null.
   */
  readonly flush = (
    skip: (habitId: string) => boolean
  ): Promise<HabitEntryOutcome | null> => {
    this.running ??= this.sendAll(skip).finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private async sendAll(
    skip: (habitId: string) => boolean
  ): Promise<HabitEntryOutcome | null> {
    const tried = new Set<string>();
    const failed = new Set<string>();
    // Read anew every time, because entries can be added meanwhile.
    for (;;) {
      const next = (await this.show()).find(
        ({ key, habitId, stopped }) =>
          !stopped && !tried.has(key) && !failed.has(habitId) && !skip(habitId)
      );
      if (!next) return null;
      tried.add(next.key);
      let outcome = await this.send(next);
      // Asking again tells whether the server has it, so that no total counts
      // it twice meanwhile.
      if (outcome === 'unconfirmed') outcome = await this.send(next);
      const reason = STOPS[outcome];
      if (reason) await this.kept.stop(next.key, reason).catch(() => {});
      else if (HABIT_ONLY.has(outcome)) {
        failed.add(next.habitId);
        if (failed.size >= MOST_FAILED) return outcome;
      } else if (!GOES_ON.has(outcome)) return outcome;
    }
  }
}
