import { type HabitEntryContent, sameContent } from '../data/habits-api';
import type {
  DroppedEntry,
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
  // It was deleted, taken back or changed a moment ago.
  'stopped',
]);

/** An answer about what was sent, and not about what it was changed to since. */
const OF_CONTENT: ReadonlySet<HabitEntryOutcome> = new Set([
  'saved',
  'stopped',
  'refused',
]);

/** One habit that cannot be read must not hold back the others. */
const HABIT_ONLY: ReadonlySet<HabitEntryOutcome> = new Set([
  'unavailable',
  'malformed',
]);
/** With this many of them it is the server, and the rest waits. */
const MOST_FAILED = 3;

/** One that is taken back while it is sent gets another turn for that. */
const turnOf = ({ key, undone }: Pick<WaitingEntry, 'key' | 'undone'>) =>
  `${undone} ${key}`;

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

/** Why an entry was stopped, and for which content if not for any. */
interface Stop {
  readonly reason: StoppedEntry;
  readonly only?: HabitEntryContent;
}

export interface SentAs {
  readonly outcome: HabitEntryOutcome;
  /** What the phone keeps the entry under now, if that can have changed. */
  readonly key?: string | null;
}

/** Sends the kept entries one after the other, oldest first. */
export class WaitingEntries {
  private shown: readonly WaitingEntry[] = [];
  private running: Promise<HabitEntryOutcome | null> | null = null;

  /** Why one was stopped while the phone could not note it, by turn. */
  private readonly unkept = new Map<string, Stop>();

  constructor(
    private readonly kept: KeptEntryList,
    private readonly send: (entry: WaitingEntry) => Promise<SentAs>,
    private readonly changed: (entries: readonly WaitingEntry[]) => void
  ) {}

  /** Shows what is kept now, or was last, while the phone cannot read it. */
  readonly show = async (): Promise<readonly WaitingEntry[]> => {
    const entries = await this.kept.read().catch(() => this.shown);
    this.shown = entries.map((entry) => {
      const unkept = this.unkept.get(turnOf(entry));
      const isStopped =
        unkept && (!unkept.only || sameContent(unkept.only, entry.content));
      return !entry.stopped && isStopped
        ? { ...entry, stopped: unkept.reason }
        : entry;
    });
    this.changed(this.shown);
    return this.shown;
  };

  /** Takes one off the list that is confirmed or deleted. */
  readonly hide = (id: string): void => {
    this.shown = this.shown.filter((entry) => entry.id !== id);
    this.changed(this.shown);
  };

  /** As `drop` of what the phone keeps. */
  readonly drop = async (
    id: string,
    alsoSent: boolean
  ): Promise<DroppedEntry> => {
    const result = await this.kept.drop(id, alsoSent);
    if (result === 'deleted') this.hide(id);
    return result;
  };

  /** Sends a stopped one again. Fails when the phone could not note that. */
  readonly sendAgain = async (key: string): Promise<void> => {
    const entry = this.shown.find((one) => one.key === key);
    if (!entry) return;
    await this.kept.stop(entry, null);
    this.unkept.delete(turnOf(entry));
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
    await this.noteStopped();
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
      let sent = next;
      let { outcome, key } = await this.send(sent);
      // Asking again tells whether the server has it, so that no total counts
      // it twice meanwhile.
      if (outcome === 'unconfirmed') {
        // By now the phone has noted what was sent.
        const noted = (await this.show()).find(
          (entry) => turnOf(entry) === turnOf(next)
        );
        if (noted) {
          sent = noted;
          ({ outcome, key } = await this.send(sent));
        }
      }
      // Undoing or trying again needs the key that the phone has now.
      if (key && key !== next.key) await this.show();
      const reason = STOPS[outcome];
      if (reason) {
        await this.stop(
          { ...sent, key: key ?? sent.key },
          {
            reason,
            ...(OF_CONTENT.has(outcome) && { only: sent.content }),
          }
        );
      } else if (HABIT_ONLY.has(outcome)) {
        failed.add(next.habitId);
        if (failed.size >= MOST_FAILED) return outcome;
      } else if (!GOES_ON.has(outcome)) return outcome;
      // What the person changed while it was sent gets a turn of its own.
      if (OF_CONTENT.has(outcome)) {
        const now = (await this.show()).find(({ id }) => id === sent.id);
        if (now && !sameContent(now.content, sent.content)) {
          tried.delete(turnOf(now));
          // The refused one met no other entry. Without this the person is asked.
          if (reason && !sent.checking) {
            await this.kept.check(now.key, false).catch(() => {});
          }
        }
      }
    }
  }

  /** Until the phone can note it, it is not sent by itself either. */
  private async stop(entry: WaitingEntry, stop: Stop): Promise<void> {
    const turn = turnOf(entry);
    this.unkept.set(turn, stop);
    await this.kept.stop(entry, stop.reason, stop.only).then(
      () => this.unkept.delete(turn),
      () => {}
    );
  }

  /** Once more for those that the phone could not note before. */
  private async noteStopped(): Promise<void> {
    if (this.unkept.size === 0) return;
    for (const entry of await this.show()) {
      const unkept = this.unkept.get(turnOf(entry));
      if (entry.stopped && unkept) await this.stop(entry, unkept);
    }
  }
}
