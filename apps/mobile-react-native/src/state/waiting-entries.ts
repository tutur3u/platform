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
  // It was deleted or taken back a moment ago.
  'stopped',
]);

/** One habit that cannot be read must not hold back the others. */
const HABIT_ONLY: ReadonlySet<HabitEntryOutcome> = new Set([
  'unavailable',
  'malformed',
]);
/** With this many of them it is the server, and the rest waits. */
const MOST_FAILED = 3;

/** One that is taken back while it is sent gets another turn for that. */
const turnOf = ({ key, undone }: WaitingEntry) => `${undone} ${key}`;

/**
 * Whether the server may still have exactly what was taken back. Once it has
 * something else there, that stays and nothing has to wait.
 */
export const isOpenUndo = (
  undone: boolean,
  stopped: StoppedEntry | null
): boolean => undone && stopped !== 'changed';

/**
 * What the person logged after undoing something must not be taken for what they
 * undid, in a habit with one entry a day.
 */
const isUndoneBefore = (
  { undone, stopped, habitId, content }: WaitingEntry,
  later: WaitingEntry
) =>
  isOpenUndo(undone, stopped) &&
  habitId === later.habitId &&
  content.entryDate === later.content.entryDate;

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
      const entries = await this.show();
      const next = entries.find(
        (entry, index) =>
          !entry.stopped &&
          !tried.has(turnOf(entry)) &&
          !failed.has(entry.habitId) &&
          !skip(entry.habitId) &&
          !entries.slice(0, index).some((other) => isUndoneBefore(other, entry))
      );
      if (!next) return null;
      tried.add(turnOf(next));
      let outcome = await this.send(next);
      // Asking again tells whether the server has it, so that no total counts
      // it twice meanwhile.
      if (outcome === 'unconfirmed') {
        // By now the phone has noted what was sent.
        const noted = (await this.show()).find(
          (entry) => turnOf(entry) === turnOf(next)
        );
        if (noted) outcome = await this.send(noted);
      }
      const reason = STOPS[outcome];
      if (reason) await this.kept.stop(next.key, reason).catch(() => {});
      else if (HABIT_ONLY.has(outcome)) {
        failed.add(next.habitId);
        if (failed.size >= MOST_FAILED) return outcome;
      } else if (!GOES_ON.has(outcome)) return outcome;
    }
  }
}
