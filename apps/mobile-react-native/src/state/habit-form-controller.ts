import {
  type HabitContent,
  type HabitsService,
  sameHabit,
} from '../data/habits-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import type { HabitTracker } from '../logic/habits';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface HabitFormState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** The habit being changed; null for a new one. */
  readonly habit: HabitTracker | null;
  /** Keys of the fields that the latest entries have values for. */
  readonly loggedFields: readonly string[];
  /** The habit as someone else changed it. The person decides. */
  readonly conflict: HabitTracker | null;
}

/** Saved, or why not. `conflict` waits for `replaceTheirs`. */
export type HabitFormOutcome = 'saved' | RequestFailure;

export interface HabitFormOptions {
  readonly workspaceId: string;
  /** Null for a new habit. */
  readonly habitId: string | null;
  readonly api: HabitsService;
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
      const logged = entries.flatMap(({ values }) =>
        Object.keys(values).filter((key) => values[key] !== null)
      );
      this.patch({
        load: 'ready',
        habit: tracker,
        loggedFields: [...new Set(logged)],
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
    const outcome = await this.submit(this.waiting, conflict);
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
    this.sent = first;
    this.confirmed(habit);
    if (!repeated || sameHabit(habit, content)) return;
    this.compare(habit, first, null);
    await this.send(habit, content);
  }

  private async change(
    base: HabitTracker,
    content: HabitContent,
    accepted: HabitTracker | null
  ): Promise<void> {
    // The server replaces a habit without looking, so look first.
    const { tracker: theirs } = await this.read(base.id);
    if (!sameHabit(theirs, content)) {
      this.compare(theirs, base, accepted);
      await this.send(theirs, content);
    }
  }

  private async send(
    habit: HabitTracker,
    content: HabitContent
  ): Promise<void> {
    const { api, workspaceId } = this.options;
    this.base = habit;
    this.sent = content;
    this.confirmed(
      await api.updateHabit(workspaceId, habit.id, content, this.life.signal)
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
    accepted: HabitTracker | null
  ): void {
    if (
      [known, accepted, this.sent].some(
        (item) => item && sameHabit(theirs, item)
      )
    ) {
      return;
    }
    this.patch({ conflict: theirs });
    throw new RequestError('conflict');
  }

  private read(habitId: string) {
    const { api, workspaceId } = this.options;
    return api.detail(workspaceId, habitId, this.life.signal);
  }

  private patch(change: Partial<HabitFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
