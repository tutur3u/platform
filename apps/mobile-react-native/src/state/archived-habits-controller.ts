import type { HabitsService } from '../data/habits-api';
import {
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  type HabitClock,
  habitToday,
  type HabitTracker,
} from '../logic/habits';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface ArchivedHabitsState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** Latest first. Null until the list was read once. */
  readonly habits: readonly HabitTracker[] | null;
  /** The habit that is being brought back. */
  readonly restoring: string | null;
  /** Why the last one did not come back. */
  readonly problem: RequestFailure | null;
}

export interface ArchivedHabitsOptions {
  readonly workspaceId: string;
  readonly api: HabitsService;
  readonly clock: () => HabitClock;
}

/** The habits of one workspace that were archived, and bringing one back. */
export class ArchivedHabitsController extends Store<ArchivedHabitsState> {
  private readonly life = new AbortController();
  private run = new AbortController();

  constructor(private readonly options: ArchivedHabitsOptions) {
    super({
      load: 'loading',
      failure: null,
      habits: null,
      restoring: null,
      problem: null,
    });
  }

  /** Why it could not be read, or null. */
  readonly refresh = async (): Promise<RequestFailure | null> => {
    this.run.abort();
    if (this.life.signal.aborted) return null;
    const run = (this.run = new AbortController());
    const { api, workspaceId } = this.options;
    this.patch({ load: 'loading' });
    try {
      const habits = await api.listArchived(
        workspaceId,
        this.today(),
        run.signal
      );
      if (run.signal.aborted) return null;
      this.patch({ load: 'ready', failure: null, habits });
      return null;
    } catch (error) {
      const failure = requestFailureOf(error, run.signal);
      if (failure === 'stopped') return null;
      this.patch({
        load: 'failed',
        failure,
        // Nothing the server no longer shows to this person stays on screen.
        ...((failure === 'forbidden' || failure === 'notEnabled') && {
          habits: null,
        }),
      });
      return failure;
    }
  };

  /** Null once the server confirmed it. Asking twice changes nothing. */
  readonly restore = async (id: string): Promise<RequestFailure | null> => {
    if (this.getSnapshot().restoring) return 'stopped';
    const { api, workspaceId } = this.options;
    const { signal } = this.life;
    const { habits: listed } = this.getSnapshot();
    const known = listed?.find((habit) => habit.id === id);
    // A list without it says that it came back already.
    if (!known) return listed ? null : 'stopped';
    // A list on its way may be older.
    this.run.abort();
    this.patch({ restoring: id, problem: null });
    let problem: RequestFailure | null = null;
    try {
      await api.restoreHabit(workspaceId, known, this.today(), signal);
      const { habits } = this.getSnapshot();
      this.patch({
        habits: habits?.filter((habit) => habit.id !== id) ?? null,
      });
    } catch (error) {
      problem = requestFailureOf(error, signal);
      this.patch({ problem });
    } finally {
      this.patch({ restoring: null });
    }
    if (problem === 'signInAgain' || problem === 'stopped') return problem;
    // Also after a failure: the list then shows what became of it.
    return (await this.refresh()) === 'signInAgain' ? 'signInAgain' : problem;
  };

  readonly dismissProblem = (): void => this.patch({ problem: null });

  readonly dispose = (): void => {
    this.life.abort();
    this.run.abort();
  };

  private today = () => habitToday(this.options.clock());

  private patch(change: Partial<ArchivedHabitsState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
