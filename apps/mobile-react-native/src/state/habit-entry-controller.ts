import {
  entryWasRemoved,
  type HabitEntryContent,
  type HabitsService,
} from '../data/habits-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  type HabitClock,
  habitDetailTotal,
  type HabitDetailResponse,
  type HabitEntry,
  habitToday,
  habitTotalWith,
  habitTotalWithout,
} from '../logic/habits';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export type HabitEntryFailure =
  | RequestFailure
  /** The habit has one entry a day, and that day has another one. */
  | 'dayTaken';

/** What saving would replace. The person decides. */
export type HabitEntryConflict =
  /** The entry on the server is not the one the person started from. */
  | { readonly kind: 'changed'; readonly theirs: HabitEntry }
  /** The day may have an older entry that the server does not list. */
  | { readonly kind: 'maybe'; readonly theirs: null };

export interface HabitEntryFormState {
  readonly load: LoadState;
  readonly failure: HabitEntryFailure | null;
  readonly detail: HabitDetailResponse | null;
  /** The entry being changed; null for a new one. */
  readonly entry: HabitEntry | null;
  readonly total: number;
  readonly conflict: HabitEntryConflict | null;
}

/** Saved, or why not. `conflict` waits for `replaceTheirs`. */
export type HabitEntryOutcome = 'saved' | HabitEntryFailure;

export interface HabitEntryFormOptions {
  readonly workspaceId: string;
  readonly habitId: string;
  /** Null to log something new. */
  readonly entryId: string | null;
  readonly userId: string;
  readonly api: HabitsService;
  readonly clock: () => HabitClock;
  readonly newId: () => string;
  /** The server confirmed `entry`, which makes the person's total `total`. */
  readonly onSaved?: (entry: HabitEntry, total: number) => void;
  /** The server confirmed that `entry` is gone, which leaves `total`. */
  readonly onRemoved?: (entry: HabitEntry, total: number) => void;
}

/** The server lists this many entries of a habit at most. */
export const LISTED_ENTRIES = 50;

/**
 * Logs or changes one entry. Nothing counts as saved before the server's
 * answer, and nothing is sent again unless the person asks.
 */
export class HabitEntryController extends Store<HabitEntryFormState> {
  readonly habitId: string;
  readonly openedAt: Date;
  private readonly life = new AbortController();
  /** A new entry whose answer was lost, to be repeated under the same key. */
  private pending: { key: string; content: HabitEntryContent } | null = null;
  /** What the next save changes; the form keeps the entry it opened with. */
  private base: HabitEntry | null = null;
  /** The entry this form logged. */
  private loggedId: string | null = null;
  /** The last change sent, to know the person's own from someone else's. */
  private sent: HabitEntryContent | null = null;
  private waiting: HabitEntryContent | null = null;
  private saving = false;

  constructor(private readonly options: HabitEntryFormOptions) {
    super({
      load: 'loading',
      failure: null,
      detail: null,
      entry: null,
      total: 0,
      conflict: null,
    });
    this.habitId = options.habitId;
    this.openedAt = options.clock().now;
  }

  get unconfirmed(): HabitEntryContent | null {
    return this.pending?.content ?? null;
  }

  readonly load = async (): Promise<void> => {
    const { entryId, clock, userId } = this.options;
    this.patch({ load: 'loading', failure: null });
    try {
      const detail = await this.read();
      const today = habitToday(clock());
      const entry = this.own(detail).find((item) =>
        entryId ? item.id === entryId : oneADay(detail) && onDay(item, today)
      );
      if (entryId && !entry) throw new RequestError('gone');
      this.base = entry ?? null;
      this.patch({
        load: 'ready',
        detail,
        entry: entry ?? null,
        total: habitDetailTotal(detail, userId, clock()),
      });
    } catch (error) {
      this.patch({
        load: 'failed',
        failure: requestFailureOf(error, this.life.signal),
      });
    }
  };

  readonly save = (content: HabitEntryContent): Promise<HabitEntryOutcome> =>
    this.submit(content, null);

  /** Saves over what the person was shown, and over nothing newer. */
  readonly replaceTheirs = async (): Promise<HabitEntryOutcome> => {
    const { conflict } = this.getSnapshot();
    if (!this.waiting || !conflict) return 'stopped';
    let outcome: HabitEntryOutcome;
    try {
      outcome = await this.submit(this.waiting, conflict);
    } catch {
      // Whatever broke, nobody knows how far the change got.
      outcome = 'unconfirmed';
    }
    if (outcome === 'saved') this.patch({ conflict: null });
    else if (outcome !== 'conflict' && outcome !== 'stopped') {
      this.patch({ conflict: null, failure: outcome });
    }
    return outcome;
  };

  readonly keepEditing = (): void => this.patch({ conflict: null });

  readonly remove = async (): Promise<HabitEntryOutcome> => {
    const { entry, detail, total } = this.getSnapshot();
    if (!entry || !detail || this.saving) return 'stopped';
    const { api, workspaceId, userId, clock, onRemoved } = this.options;
    return this.run(async () => {
      try {
        await api.deleteEntry(workspaceId, entry, this.life.signal);
      } catch (error) {
        if (requestFailureOf(error, this.life.signal) !== 'gone') throw error;
        // A phone may repeat a delete by itself; the repeat finds nothing.
        const left = this.own(await this.read());
        if (left.some(({ id }) => id === entry.id)) throw error;
      }
      if (this.life.signal.aborted) return;
      onRemoved?.(
        entry,
        habitTotalWithout(detail, entry.id, total, userId, clock())
      );
    });
  };

  readonly dispose = (): void => this.life.abort();

  private async submit(
    content: HabitEntryContent,
    accepted: HabitEntryConflict | null
  ): Promise<HabitEntryOutcome> {
    if (this.saving) return 'stopped';
    this.waiting = content;
    this.patch({ failure: null });
    return this.run(() => this.write(content, accepted));
  }

  private async run(work: () => Promise<unknown>): Promise<HabitEntryOutcome> {
    this.saving = true;
    try {
      await work();
      return 'saved';
    } catch (error) {
      if (error instanceof DayTaken) return 'dayTaken';
      return requestFailureOf(error, this.life.signal);
    } finally {
      this.saving = false;
    }
  }

  private async write(
    content: HabitEntryContent,
    accepted: HabitEntryConflict | null
  ): Promise<void> {
    const entry = this.baseFor(content);
    // What the form was opened with may have changed since.
    const detail = await this.read();
    if (entry) {
      const listed = this.own(detail).find(({ id }) => id === entry.id);
      if (!listed && detail.entries.length < LISTED_ENTRIES) {
        throw new RequestError('gone');
      }
      if (listed) this.compare(listed, entry, accepted);
      const other = this.own(detail).some(
        (item) => item.id !== entry.id && onDay(item, content.entryDate)
      );
      if (oneADay(detail) && other) throw new DayTaken();
      return this.change(listed ?? entry, content, detail);
    }
    if (oneADay(detail)) {
      const theirs = this.own(detail).find((item) =>
        onDay(item, content.entryDate)
      );
      if (theirs) {
        this.compare(theirs, this.getSnapshot().entry, accepted);
        this.pending = null;
        return this.change(theirs, content, detail);
      }
      this.checkOlderDays(detail, content, accepted);
    }
    await this.create(content, detail);
  }

  /**
   * A form for logging picks up the day's entry. Under another day it logs
   * that day instead of moving the entry there. What the form logged itself
   * stays the entry it changes.
   */
  private baseFor({ entryDate }: HabitEntryContent): HabitEntry | null {
    const { base } = this;
    if (!base || this.options.entryId || base.id === this.loggedId) return base;
    return onDay(base, entryDate) ? base : null;
  }

  private async create(
    content: HabitEntryContent,
    detail: HabitDetailResponse
  ): Promise<void> {
    const { api, workspaceId, habitId, newId } = this.options;
    const repeated = this.pending;
    const { key, content: first } = (this.pending ??= {
      key: newId(),
      content,
    });
    try {
      const saved = await api.createEntry(
        workspaceId,
        habitId,
        key,
        first,
        this.life.signal
      );
      this.pending = null;
      this.sent = first;
      this.loggedId = saved.id;
      this.confirmed(saved, detail);
      if (!sameContent(first, content)) {
        await this.change(saved, content, detail);
      }
    } catch (error) {
      const failure = requestFailureOf(error, this.life.signal);
      if (repeated && this.pending && failure === 'conflict') {
        // The server knows the key, so logging anew could count twice.
        if (!entryWasRemoved(error)) throw new RequestError('unconfirmed');
        this.pending = null;
        return this.create(content, detail);
      }
      // Without a lost answer there is nothing to repeat.
      if (!repeated && failure !== 'unconfirmed') this.pending = null;
      throw error;
    }
  }

  private async change(
    entry: HabitEntry,
    content: HabitEntryContent,
    detail: HabitDetailResponse
  ): Promise<void> {
    this.base = entry;
    this.sent = content;
    const saved = await this.options.api.updateEntry(
      this.options.workspaceId,
      entry,
      content,
      detail.tracker.primaryMetricKey,
      this.life.signal
    );
    this.confirmed(saved, detail);
  }

  private confirmed(saved: HabitEntry, detail: HabitDetailResponse): void {
    this.base = saved;
    if (this.life.signal.aborted) return;
    const { userId, clock, onSaved } = this.options;
    onSaved?.(saved, habitTotalWith(detail, saved, userId, clock()));
  }

  /** Stops when the server's entry is neither known nor the person's own. */
  private compare(
    theirs: HabitEntry,
    known: HabitEntry | null,
    accepted: HabitEntryConflict | null
  ): void {
    const same = (item: HabitEntry | null | undefined) =>
      item?.id === theirs.id && item.updatedAt === theirs.updatedAt;
    const mine = [this.sent, this.pending?.content].some(
      (content) => content && sameContent(content, theirs)
    );
    if (same(known) || same(accepted?.theirs) || mine) return;
    this.patch({ conflict: { kind: 'changed', theirs } });
    throw new RequestError('conflict');
  }

  private checkOlderDays(
    { entries }: HabitDetailResponse,
    { entryDate }: HabitEntryContent,
    accepted: HabitEntryConflict | null
  ): void {
    const { clock } = this.options;
    if (
      entries.length < LISTED_ENTRIES ||
      entryDate >= habitToday(clock()) ||
      accepted?.kind === 'maybe'
    ) {
      return;
    }
    this.patch({ conflict: { kind: 'maybe', theirs: null } });
    throw new RequestError('conflict');
  }

  private read(): Promise<HabitDetailResponse> {
    const { api, workspaceId, habitId } = this.options;
    return api.detail(workspaceId, habitId, this.life.signal);
  }

  private own({ entries }: HabitDetailResponse): HabitEntry[] {
    return entries.filter(({ userId }) => userId === this.options.userId);
  }

  private patch(change: Partial<HabitEntryFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}

class DayTaken extends Error {}

const oneADay = ({ tracker }: HabitDetailResponse) =>
  tracker.trackingMode === 'daily_summary';

const onDay = (entry: HabitEntry, day: string) =>
  entry.entryDate.slice(0, 10) === day;

function sameContent(a: HabitEntryContent, b: HabitEntryContent): boolean {
  const text = ({ entryDate, values, note, tags }: HabitEntryContent) =>
    JSON.stringify([
      entryDate.slice(0, 10),
      Object.entries(values)
        .filter(([, value]) => value !== null)
        .sort(([left], [right]) => (left < right ? -1 : 1)),
      note || null,
      tags,
    ]);
  return text(a) === text(b);
}
