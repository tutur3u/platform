import {
  type AccountReads,
  ApiError,
  type ApiFailure,
  type MyTask,
} from '../data/account-api';
import type { Workspace } from '../logic/workspace';
import { Store } from './store';

export type LoadState = 'loading' | 'ready' | 'failed';

export interface TasksState {
  readonly workspaces: readonly Workspace[];
  readonly workspacesLoad: LoadState;
  readonly workspacesFailure: ApiFailure | null;
  readonly selected: Workspace | null;
  readonly tasks: readonly MyTask[];
  readonly tasksLoad: LoadState;
  readonly tasksFailure: ApiFailure | null;
  /** When the shown tasks were read; null when none were. */
  readonly loadedAt: Date | null;
  readonly hasMoreCompleted: boolean;
}

const noTasks = {
  tasks: [],
  tasksFailure: null,
  loadedAt: null,
  hasMoreCompleted: false,
} as const;

/**
 * One account's workspaces and the tasks of the selected one. Everything stays
 * in memory. An answer for an earlier selection, account or refresh is dropped.
 */
export class TasksController extends Store<TasksState> {
  private disposed = false;
  private workspacesRun = 0;
  private tasksRun = 0;
  private completedPage = 0;

  constructor(
    private readonly api: AccountReads,
    private readonly onSessionEnded: () => void
  ) {
    super({
      workspaces: [],
      workspacesLoad: 'loading',
      workspacesFailure: null,
      selected: null,
      tasksLoad: 'loading',
      ...noTasks,
    });
  }

  readonly refresh = async (): Promise<void> => {
    const run = ++this.workspacesRun;
    const current = () => !this.disposed && run === this.workspacesRun;
    this.patch({ workspacesLoad: 'loading' });
    let workspaces: Workspace[];
    try {
      workspaces = await this.api.workspaces();
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      this.patch({ workspacesLoad: 'failed', workspacesFailure: failure });
      if (failure === 'signInAgain') this.onSessionEnded();
      return;
    }
    if (!current()) return;
    this.patch({
      workspaces,
      workspacesLoad: 'ready',
      workspacesFailure: null,
    });
    const { selected } = this.getSnapshot();
    const next =
      workspaces.find(({ id }) => id === selected?.id) ??
      workspaces.find(({ personal }) => personal) ??
      workspaces[0] ??
      null;
    if (next?.id === selected?.id && next) {
      this.patch({ selected: next });
      await this.refreshTasks();
    } else {
      await this.select(next);
    }
  };

  /** Shows nothing of the earlier workspace while the new one loads. */
  readonly select = async (workspace: Workspace | null): Promise<void> => {
    this.tasksRun++;
    this.patch({ selected: workspace, tasksLoad: 'loading', ...noTasks });
    if (workspace) await this.refreshTasks();
  };

  readonly refreshTasks = async (): Promise<void> => {
    const { selected } = this.getSnapshot();
    if (!selected) return;
    const run = ++this.tasksRun;
    this.patch({ tasksLoad: 'loading' });
    await this.load(selected, 0, run);
  };

  readonly loadMoreCompleted = async (): Promise<void> => {
    const { selected, hasMoreCompleted, tasksLoad } = this.getSnapshot();
    if (!selected || !hasMoreCompleted || tasksLoad === 'loading') return;
    const run = ++this.tasksRun;
    this.patch({ tasksLoad: 'loading' });
    await this.load(selected, this.completedPage + 1, run);
  };

  dispose(): void {
    this.disposed = true;
  }

  private async load(workspace: Workspace, page: number, run: number) {
    const current = () => !this.disposed && run === this.tasksRun;
    try {
      const answer = await this.api.myTasks(workspace, page);
      if (!current()) return;
      this.completedPage = page;
      const earlier = page > 0 ? this.getSnapshot().tasks : [];
      // Later pages repeat the open tasks, and a task can move between pages.
      const seen = new Set(earlier.map(({ id }) => id));
      this.patch({
        tasks: [...earlier, ...answer.tasks.filter(({ id }) => !seen.has(id))],
        tasksLoad: 'ready',
        tasksFailure: null,
        loadedAt: new Date(),
        hasMoreCompleted: answer.hasMoreCompleted,
      });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      this.patch({
        // Tasks the person may no longer read do not stay on the screen.
        ...(failure === 'forbidden' ? noTasks : {}),
        tasksLoad: 'failed',
        tasksFailure: failure,
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  private patch(change: Partial<TasksState>): void {
    if (!this.disposed) this.set({ ...this.getSnapshot(), ...change });
  }
}

function failureOf(error: unknown): ApiFailure {
  return error instanceof ApiError ? error.failure : 'unavailable';
}
