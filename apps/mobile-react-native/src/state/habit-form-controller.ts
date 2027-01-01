import {
  changedParts,
  type HabitContent,
  type HabitPart,
  type HabitsService,
  sameHabit,
} from '../data/habits-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  type HabitClock,
  habitToday,
  type HabitTracker,
} from '../logic/habits';
import { changedValues, type HabitValue, withValues } from './habit-merge';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface HabitFormState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** The habit being changed; null for a new one. */
  readonly habit: HabitTracker | null;
  /** Keys of the fields that the latest entries have values or a total for. */
  readonly loggedFields: readonly string[];
  /** The habit as someone else changed it. The person decides. */
  readonly conflict: HabitTracker | null;
  /** What they changed in it. */
  readonly theirParts: readonly HabitPart[];
}

/** Saved, or why not. `conflict` waits for `replaceTheirs`. */
export type HabitFormOutcome = 'saved' | RequestFailure;

export interface HabitFormOptions {
  readonly workspaceId: string;
  /** Null for a new habit. */
  readonly habitId: string | null;
  readonly api: HabitsService;
  readonly clock: () => HabitClock;
  readonly newId: () => string;
  /** The server confirmed `habit`. */
  readonly onSaved?: (habit: HabitTracker) => void;
}

/**
 * Creates or changes one habit. Nothing counts as saved before the server's
 * answer, and nothing is sent again unless the person asks.
 */
export class HabitFormController extends Store<HabitFormState> {
  readonly habitId: string | null;
  private readonly life = new AbortController();
  /** A new habit whose answer was lost, to be repeated under the same key. */
  private pending: { key: string; content: HabitContent } | null = null;
  /** What the server last showed of the habit the next save changes. */
  private base: HabitTracker | null = null;
  /** What the form showed before the person changed anything. */
  private opened: HabitContent | null = null;
  /**
   * What stays the person's own choice even as it was at first: they changed it
   * in a save that may have reached the server, or were asked about it.
   */
  private readonly mine = new Set<HabitValue>();
  /** The last change sent, to know the person's own from someone else's. */
  private sent: HabitContent | null = null;
  private waiting: HabitContent | null = null;
  private saving = false;

  constructor(private readonly options: HabitFormOptions) {
    super({
      load: options.habitId ? 'loading' : 'ready',
      failure: null,
      habit: null,
      loggedFields: [],
      conflict: null,
      theirParts: [],
    });
    this.habitId = options.habitId;
  }

  /** True while a new habit may or may not be on the server. */
  get unconfirmed(): boolean {
    return this.pending !== null;
  }

  /** For an existing habit. */
  readonly load = async (): Promise<void> => {
    const { habitId } = this.options;
    if (!habitId) return;
    this.patch({ load: 'loading', failure: null });
    try {
      const { tracker, entries } = await this.read(habitId);
      this.base = tracker;
      this.opened = tracker;
      const logged = entries.flatMap(({ values }) =>
        Object.keys(values).filter((key) => values[key] !== null)
      );
      this.patch({
        load: 'ready',
        habit: tracker,
        loggedFields: [
          // The server keeps the number that counts apart from the values.
          ...new Set(
            entries.length ? [tracker.primaryMetricKey, ...logged] : []
          ),
        ],
      });
    } catch (error) {
      this.patch({
        load: 'failed',
        failure: requestFailureOf(error, this.life.signal),
      });
    }
  };

  readonly save = (content: HabitContent): Promise<HabitFormOutcome> =>
    this.submit(content, null);

  /** Saves over what the person was shown, and over nothing newer. */
  readonly replaceTheirs = async (): Promise<HabitFormOutcome> => {
    const { conflict } = this.getSnapshot();
    if (!this.waiting || !conflict) return 'stopped';
    let outcome: HabitFormOutcome;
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

  readonly dispose = (): void => this.life.abort();

  private async submit(
    content: HabitContent,
    accepted: HabitTracker | null
  ): Promise<HabitFormOutcome> {
    if (this.saving) return 'stopped';
    this.saving = true;
    this.waiting = content;
    this.patch({ failure: null });
    try {
      if (this.base) await this.change(this.base, content, accepted);
      else await this.create(content);
      return 'saved';
    } catch (error) {
      return requestFailureOf(error, this.life.signal);
    } finally {
      this.saving = false;
    }
  }

  private async create(content: HabitContent): Promise<void> {
    const { api, workspaceId, newId } = this.options;
    const repeated = this.pending;
    const { key, content: first } = (this.pending ??= {
      key: newId(),
      content,
    });
    let habit: HabitTracker;
    try {
      ({ habit } = await api.createHabit(
        workspaceId,
        key,
        first,
        this.life.signal
      ));
    } catch (error) {
      // Without a lost answer there is nothing to repeat.
      if (
        !repeated &&
        requestFailureOf(error, this.life.signal) !== 'unconfirmed'
      ) {
        this.pending = null;
      }
      throw error;
    }
    this.pending = null;
    // It was created and then archived elsewhere. That stays so.
    if (habit.archivedAt) throw new RequestError('gone');
    this.sent = first;
    this.opened = first;
    this.confirmed(habit);
    if (!repeated) return;
    // Someone may have changed it since, which the person has not seen.
    this.base = { ...habit, ...first };
    await this.apply(habit, first, content, null);
  }

  private async change(
    base: HabitTracker,
    content: HabitContent,
    accepted: HabitTracker | null
  ): Promise<void> {
    // Compare with the latest habit before sending.
    const { tracker: theirs } = await this.read(base.id);
    await this.apply(theirs, base, content, accepted);
  }

  /** Changes what the person changed, and leaves the rest as the server has it. */
  private async apply(
    theirs: HabitTracker,
    known: HabitContent,
    content: HabitContent,
    accepted: HabitTracker | null,
    again = false
  ): Promise<void> {
    const changed = changedValues(this.opened ?? known, content);
    const wanted = withValues(theirs, content, [...this.mine, ...changed]);
    if (!sameHabit(theirs, wanted)) {
      this.compare(theirs, known, accepted, changed);
      try {
        await this.send(theirs, wanted);
      } catch (error) {
        const failure = requestFailureOf(error, this.life.signal);
        if (failure === 'conflict') {
          // It changed after it was read a moment ago.
          if (again) throw new RequestError('unconfirmed');
          const { tracker: latest } = await this.read(theirs.id);
          return this.apply(latest, theirs, content, null, true);
        }
        // Taking the change back has to undo it on the server as well.
        if (failure === 'unconfirmed') {
          for (const value of changed) this.mine.add(value);
        }
        throw error;
      }
    }
    this.opened = content;
    this.mine.clear();
  }

  private async send(
    habit: HabitTracker,
    content: HabitContent
  ): Promise<void> {
    const { api, workspaceId, clock } = this.options;
    this.base = habit;
    this.sent = content;
    this.confirmed(
      await api.updateHabit(
        workspaceId,
        habit,
        content,
        habitToday(clock()),
        this.life.signal
      )
    );
  }

  private confirmed(habit: HabitTracker): void {
    this.base = habit;
    if (!this.life.signal.aborted) this.options.onSaved?.(habit);
  }

  /** Stops when the server's habit is neither known nor the person's own. */
  private compare(
    theirs: HabitTracker,
    known: HabitContent,
    accepted: HabitTracker | null,
    changed: readonly HabitValue[]
  ): void {
    const { opened, sent } = this;
    // Also where they agreed before and the server then refused the change.
    for (const value of changedValues(opened ?? known, theirs)) {
      if (changed.includes(value)) this.mine.add(value);
    }
    if (
      [known, accepted, sent].some((item) => item && sameHabit(theirs, item))
    ) {
      return;
    }
    this.patch({
      conflict: theirs,
      theirParts: changedParts(opened ?? known, theirs).filter(
        (part) => !sent || changedParts(sent, theirs).includes(part)
      ),
    });
    throw new RequestError('conflict');
  }

  private read(habitId: string) {
    const { api, workspaceId, clock } = this.options;
    const today = habitToday(clock());
    return api.detail(workspaceId, habitId, today, this.life.signal);
  }

  private patch(change: Partial<HabitFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
