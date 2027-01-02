import {
  type AccountReads,
  ApiError,
  type ApiFailure,
  type MyTask,
} from '../data/account-api';
import {
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import { isSystemWorkspace, type Workspace } from '../logic/workspace';
import { BoardsController } from './boards-controller';
import { Store } from './store';
import { TaskCompletion } from './task-completion';
import { TaskDetailController, type TaskRef } from './task-detail-controller';
import { TaskFormController, type TaskNotice } from './task-form-controller';

export type LoadState = 'loading' | 'ready' | 'failed';

export interface TasksState {
  readonly workspaces: readonly Workspace[];
  readonly workspacesLoad: LoadState;
  readonly workspacesFailure: ApiFailure | null;
  readonly selected: Workspace | null;
  /** Another number each time `selected` becomes another workspace. */
  readonly selection: number;
  readonly tasks: readonly MyTask[];
  readonly tasksLoad: LoadState;
  readonly tasksFailure: ApiFailure | null;
  /** When the shown tasks were read; null when none were. */
  readonly loadedAt: Date | null;
  readonly hasMoreCompleted: boolean;
  /** The boards, while they are open. Tasks and forms open above them. */
  readonly boards: BoardsController | null;
  /** The open tasks, the one on the screen last. */
  readonly details: readonly TaskDetailController[];
  /** The open form for a new or existing task. */
  readonly form: TaskFormController | null;
  /** Why the last change from the list did not work. */
  readonly problem: TaskFailure | null;
  /** Stays until the person dismisses it or starts something else. */
  readonly notice: TaskNotice | null;
  /** Tasks whose change is still on its way. */
  readonly pending: readonly string[];
}

const noTasks = {
  tasks: [],
  tasksFailure: null,
  loadedAt: null,
  hasMoreCompleted: false,
} as const;

/** Whose tasks these are, and how they are changed. */
export interface TaskWriter {
  readonly userId: string;
  readonly service: TaskService;
  /** The workspace this person chose last on this phone. */
  readonly last?: {
    read(): string | null;
    keep(workspaceId: string): void;
  };
}

/**
 * One account's workspaces and the tasks of the selected one. Everything but the
 * ID of the chosen workspace stays in memory. An answer for an earlier selection,
 * account or refresh is dropped, and no change is sent once the workspace or
 * account on screen is another one.
 */
export class TasksController extends Store<TasksState> {
  private disposed = false;
  private readonly account = new AbortController();
  private workspacesRun = 0;
  private tasksRun = 0;
  private completedPage = 0;
  private readonly completion: TaskCompletion;
  /** Aborted when the workspace or account changes. */
  private changes = new AbortController();
  private toggling = new Set<string>();
  /** The task whose change is behind `problem`. */
  private failed: MyTask | null = null;
  /** What to say if the list, once read again, lacks one of these tasks. */
  private expected: readonly NonNullable<TaskFormController['leftBehind']>[] =
    [];

  constructor(
    private readonly api: AccountReads,
    private readonly onSessionEnded: () => void,
    private readonly writer: TaskWriter
  ) {
    super({
      workspaces: [],
      workspacesLoad: 'loading',
      workspacesFailure: null,
      selected: null,
      selection: 0,
      tasksLoad: 'loading',
      ...noTasks,
      boards: null,
      details: [],
      form: null,
      problem: null,
      notice: null,
      pending: [],
    });
    this.completion = new TaskCompletion(writer.service);
  }

  /** Aborted once the account left. */
  get accountSignal(): AbortSignal {
    return this.account.signal;
  }

  /** Aborted once `selection` is not the one on screen, or the account left. */
  signalOf(selection: number): AbortSignal {
    if (selection === this.getSnapshot().selection) return this.changes.signal;
    // React Native has no `AbortSignal.abort()`.
    const over = new AbortController();
    over.abort();
    return over.signal;
  }

  /** The person asked for it, so what went wrong before is settled. */
  readonly refresh = async (): Promise<void> => {
    this.patch({ problem: null });
    void this.getSnapshot().details.at(-1)?.load();
    if (await this.syncWorkspaces()) await this.refreshTasks();
  };

  /** Reads tasks again without a word, unless something is on its way. */
  readonly syncTasks = async (): Promise<void> => {
    const { tasksLoad, details } = this.getSnapshot();
    const detail = details.at(-1);
    await Promise.all([
      detail?.getSnapshot().load !== 'loading' && detail?.load(),
      tasksLoad !== 'loading' &&
        this.toggling.size === 0 &&
        this.refreshTasks(),
    ]);
  };

  /** True when the selected workspace is still the same one. */
  readonly syncWorkspaces = async (): Promise<boolean> => {
    const run = ++this.workspacesRun;
    const current = () => !this.disposed && run === this.workspacesRun;
    this.patch({ workspacesLoad: 'loading' });
    let workspaces: Workspace[];
    try {
      workspaces = await this.api.workspaces();
    } catch (error) {
      if (!current()) return false;
      const failure = failureOf(error);
      this.patch({ workspacesLoad: 'failed', workspacesFailure: failure });
      if (failure === 'signInAgain') this.onSessionEnded();
      return false;
    }
    if (!current()) return false;
    this.patch({
      workspaces,
      workspacesLoad: 'ready',
      workspacesFailure: null,
    });
    const { selected } = this.getSnapshot();
    // Only a workspace the server lists is opened, however it was chosen.
    const wanted = selected ? selected.id : this.writer.last?.read();
    const next =
      workspaces.find(({ id }) => id === wanted) ??
      workspaces.find(({ personal }) => personal) ??
      workspaces[0] ??
      null;
    if (next?.id === selected?.id && next) {
      this.patch({ selected: next });
      return true;
    }
    // The person did not ask for this, so what it interrupted is said.
    await this.show(next, this.unfinished);
    return false;
  };

  readonly select = (workspace: Workspace | null): Promise<void> => {
    if (workspace && !this.disposed) this.writer.last?.keep(workspace.id);
    return this.show(workspace, null);
  };

  /** Shows nothing of the earlier workspace while the new one loads. */
  private async show(workspace: Workspace | null, notice: TaskNotice | null) {
    this.tasksRun++;
    this.stopChanges();
    this.changes = new AbortController();
    this.toggling = new Set();
    this.expected = [];
    this.completedPage = 0;
    this.patch({
      selected: workspace,
      selection: this.getSnapshot().selection + 1,
      tasksLoad: 'loading',
      ...noTasks,
      boards: null,
      details: [],
      form: null,
      problem: null,
      notice,
      pending: [],
    });
    if (workspace) await this.refreshTasks();
  }

  readonly refreshTasks = async (): Promise<void> => {
    const { selected } = this.getSnapshot();
    if (!selected) return;
    const run = ++this.tasksRun;
    this.patch({ tasksLoad: 'loading' });
    // The completed tasks that were loaded so far stay on the screen.
    await this.load(selected, 0, this.completedPage, run);
  };

  readonly loadMoreCompleted = async (): Promise<void> => {
    const { selected, hasMoreCompleted, tasksLoad } = this.getSnapshot();
    if (!selected || !hasMoreCompleted || tasksLoad === 'loading') return;
    const run = ++this.tasksRun;
    this.patch({ tasksLoad: 'loading' });
    const next = this.completedPage + 1;
    await this.load(selected, next, next, run);
  };

  readonly openBoards = (): void => {
    const { selected, boards } = this.getSnapshot();
    if (!selected || boards || this.disposed) return;
    this.dismissNotice();
    this.patch({
      boards: new BoardsController(
        this.writer.service,
        selected.id,
        selected.personal && !isSystemWorkspace(selected),
        this.onSessionEnded
      ),
      problem: null,
    });
  };

  /** Back to My Tasks, which a move on a board can have changed. */
  readonly closeBoards = (): void => {
    this.getSnapshot().boards?.dispose();
    this.patch({ boards: null });
    void this.refreshTasks();
  };

  readonly openTask = (task: TaskRef): void => {
    const { selected, boards } = this.getSnapshot();
    if (!selected || this.disposed) return;
    const detail = new TaskDetailController(
      this.writer.service,
      { id: task.id, workspaceId: task.workspaceId ?? selected.id },
      this.writer.userId,
      this.onSessionEnded,
      boards?.getSnapshot().open?.board.viewOnly
    );
    this.dismissNotice();
    this.patch({
      details: [...this.getSnapshot().details, detail],
      problem: null,
    });
    void detail.load();
  };

  /** Goes back from the open task to the one before it, or to the list. */
  readonly closeTask = (): void => {
    const { details } = this.getSnapshot();
    const closed = details.at(-1);
    if (!closed) return;
    closed.dispose();
    const { leftBehind, mayHaveChanged } = closed.subtasks;
    this.expected = [...this.expected, ...leftBehind];
    const left = details.slice(0, -1);
    this.patch({ details: left });
    void left.at(-1)?.load();
    if (mayHaveChanged) void this.refreshTasks();
  };

  /** Opens the form for `task`, or for a new one. */
  readonly openForm = (task: TaskRef | null): void => {
    const { selected } = this.getSnapshot();
    if (!selected || this.disposed) return;
    const form = new TaskFormController(
      this.writer.service,
      {
        workspaceId: task?.workspaceId ?? selected.id,
        userId: this.writer.userId,
        personal: selected.personal && !isSystemWorkspace(selected),
        taskId: task?.id ?? null,
      },
      () => this.closeForm(),
      this.onSessionEnded
    );
    this.closeForm();
    this.dismissNotice();
    this.patch({ form, problem: null });
    void form.load();
  };

  readonly closeForm = (): void => {
    const { form } = this.getSnapshot();
    if (!form) return;
    form.dispose();
    if (form.leftBehind) this.expected = [...this.expected, form.leftBehind];
    this.patch({ form: null });
    // The change can have been made although the server never confirmed it.
    if (!form.mayHaveChanged) return;
    void this.getSnapshot().details.at(-1)?.load();
    void this.refreshTasks();
  };

  readonly dismissNotice = (): void => this.patch({ notice: null });

  /** What a new task would leave unsaid if this screen went away now. */
  get unfinished(): TaskNotice | null {
    const { form, notice, details } = this.getSnapshot();
    const [subtask] = details.flatMap(({ subtasks }) => subtasks.leftBehind);
    const left =
      (form?.leftBehind ?? subtask ?? this.expected[0])?.notice ?? notice;
    return left && !aboutDueDate(left) ? left : null;
  }

  /**
   * Marks a task done or not done. The list changes only after the server
   * confirmed it. Until the list shows the result the task is `pending`, and
   * another tap on it does nothing.
   */
  readonly toggleCompleted = (task: MyTask): Promise<void> =>
    this.complete(task, (workspaceId, signal) =>
      this.completion.toggle(workspaceId, task, signal)
    );

  /** The task that only this person can mark, because of its board. */
  get markable(): MyTask | null {
    return this.getSnapshot().problem === 'noDoneList' ? this.failed : null;
  }

  readonly markForMe = async (): Promise<void> => {
    const task = this.markable;
    if (!task) return;
    await this.complete(task, (_workspaceId, signal) =>
      this.completion.markForMe(task, signal)
    );
  };

  readonly dismissProblem = (): void => {
    this.failed = null;
    this.patch({ problem: null });
  };

  private async complete(
    task: MyTask,
    change: (workspaceId: string, signal: AbortSignal) => Promise<void>
  ): Promise<void> {
    const { selected } = this.getSnapshot();
    const { toggling } = this;
    if (!selected || this.disposed || toggling.has(task.id)) return;
    const { signal } = this.changes;
    const setPending = (pending: boolean) => {
      if (pending) toggling.add(task.id);
      else toggling.delete(task.id);
      if (!signal.aborted) this.patch({ pending: [...toggling] });
    };
    this.failed = null;
    this.dismissNotice();
    this.patch({ problem: null });
    setPending(true);
    try {
      await change(task.workspaceId ?? selected.id, signal);
    } catch (error) {
      if (signal.aborted) return;
      this.failed = task;
      this.patch({
        problem: error instanceof TaskError ? error.failure : 'unavailable',
      });
      // Released first, so that it can be tried again at once.
      setPending(false);
      // A lost answer can hide a change that was made.
      await this.refreshTasks();
      return;
    }
    if (!signal.aborted) await this.refreshTasks();
    setPending(false);
  }

  /** Tries a failed change again, unless it turned out to be made. */
  readonly retry = async (): Promise<void> => {
    const { problem, tasks } = this.getSnapshot();
    const { failed } = this;
    this.failed = null;
    const task = problem && tasks.find(({ id }) => id === failed?.id);
    if (task && task.completed === failed?.completed) {
      await this.toggleCompleted(task);
    } else await this.refresh();
  };

  dispose(): void {
    this.disposed = true;
    this.account.abort();
    this.stopChanges();
  }

  private stopChanges(): void {
    this.changes.abort();
    const { form, details, boards } = this.getSnapshot();
    boards?.dispose();
    form?.dispose();
    for (const detail of details) detail.dispose();
  }

  /** Reads the pages from `first` to `last`; `first` 0 replaces the list. */
  private async load(
    workspace: Workspace,
    first: number,
    last: number,
    run: number
  ) {
    const current = () => !this.disposed && run === this.tasksRun;
    try {
      let tasks: readonly MyTask[] = first > 0 ? this.getSnapshot().tasks : [];
      let page = first;
      let hasMoreCompleted = true;
      for (; hasMoreCompleted && page <= last; page++) {
        const answer = await this.api.myTasks(workspace, page);
        if (!current()) return;
        // Later pages repeat the open tasks, and a task can move between pages.
        const seen = new Set(tasks.map(({ id }) => id));
        tasks = [...tasks, ...answer.tasks.filter(({ id }) => !seen.has(id))];
        hasMoreCompleted = answer.hasMoreCompleted;
      }
      this.completedPage = page - 1;
      const missing = this.expected.find(
        (expected) => !tasks.some(({ id }) => id === expected.id)
      );
      this.expected = [];
      this.patch({
        ...(missing && { notice: missing.notice }),
        tasks,
        tasksLoad: 'ready',
        tasksFailure: null,
        loadedAt: new Date(),
        hasMoreCompleted,
      });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      // Without the list nobody can see whether the task is there.
      const unseen = this.expected.find(
        ({ notice }) => !aboutDueDate(notice)
      )?.notice;
      if (unseen) this.expected = [];
      this.patch({
        ...(unseen && { notice: unseen }),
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

/** These explain one list, and only once it was read without the task. */
const aboutDueDate = (notice: TaskNotice): boolean =>
  notice === 'dueLater' || notice === 'maybeDueLater';

function failureOf(error: unknown): ApiFailure {
  return error instanceof ApiError ? error.failure : 'unavailable';
}
