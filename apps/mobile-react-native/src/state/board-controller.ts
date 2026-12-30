import {
  type BoardTask,
  type TaskBoard,
  TaskError,
  type TaskFailure,
  type TaskList,
  type TaskService,
} from '../data/task-api';
import { Store } from './store';

export interface BoardState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Null until they were read. They stay while they are read again. */
  readonly lists: readonly TaskList[] | null;
  /** Newest first, and not all of them while `hasMore` is true. */
  readonly tasks: readonly BoardTask[];
  readonly hasMore: boolean;
  /** The task that is on its way to another list. */
  readonly moving: string | null;
  /** Why the last move did not go through. */
  readonly problem: TaskFailure | 'movedElsewhere' | null;
}

/** The server sends 50 tasks at a time. More are read when asked for. */
const PAGES_AT_ONCE = 4;

const failureOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** One open board. Nothing is sent or shown once `dispose` was called. */
export class BoardController extends Store<BoardState> {
  private readonly abort = new AbortController();
  private run = 0;
  private pages = PAGES_AT_ONCE;

  constructor(
    private readonly service: TaskService,
    private readonly workspaceId: string,
    readonly board: TaskBoard,
    private readonly onSessionEnded: () => void
  ) {
    super({
      load: 'loading',
      failure: null,
      lists: null,
      tasks: [],
      hasMore: false,
      moving: null,
      problem: null,
    });
  }

  /** Reads the board again, unless a move is about to do that. */
  readonly sync = async (): Promise<void> => {
    if (!this.getSnapshot().moving) await this.load();
  };

  readonly dismissProblem = (): void => this.patch({ problem: null });

  readonly loadMore = async (): Promise<void> => {
    const { hasMore, load } = this.getSnapshot();
    if (!hasMore || load === 'loading') return;
    this.pages += PAGES_AT_ONCE;
    await this.load();
  };

  private async load(): Promise<void> {
    const run = ++this.run;
    const { signal } = this.abort;
    const current = () => !signal.aborted && run === this.run;
    this.patch({ load: 'loading' });
    try {
      const [lists, tasks] = await Promise.all([
        this.service.lists(this.workspaceId, this.board.id, signal),
        this.readTasks(current),
      ]);
      if (!current()) return;
      this.patch({ load: 'ready', failure: null, lists, ...tasks });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      this.patch({
        load: 'failed',
        failure,
        // What the person may no longer read does not stay on the screen.
        ...((failure === 'gone' || failure === 'forbidden') && {
          lists: null,
          tasks: [],
          hasMore: false,
        }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  private async readTasks(current: () => boolean) {
    const tasks = new Map<string, BoardTask>();
    let cursor: string | null = null;
    for (let page = 0; page < this.pages; page++) {
      const answer = await this.service.boardTasks(
        this.workspaceId,
        this.board.id,
        cursor,
        this.abort.signal
      );
      for (const task of answer.tasks) tasks.set(task.id, task);
      cursor = answer.next;
      if (!cursor || !current()) break;
    }
    return { tasks: [...tasks.values()], hasMore: cursor !== null };
  }

  /**
   * Moves a task to another list of this board. The board shows it there only
   * once the server does. A task that is not where this board shows it was
   * moved by somebody else, and stays there.
   */
  readonly move = async (taskId: string, listId: string): Promise<void> => {
    const { tasks, moving } = this.getSnapshot();
    const { signal } = this.abort;
    const shown = tasks.find(({ id }) => id === taskId);
    if (moving || signal.aborted || !shown || shown.listId === listId) return;
    this.patch({ moving: taskId, problem: null });
    let problem: BoardState['problem'] = null;
    try {
      const now = await this.service.task(this.workspaceId, taskId, signal);
      if (now.deleted) throw new TaskError('gone');
      if (now.listId === shown.listId) {
        await this.service.update(
          this.workspaceId,
          taskId,
          { list_id: listId },
          signal
        );
      } else if (now.listId !== listId) problem = 'movedElsewhere';
    } catch (error) {
      problem = failureOf(error);
    }
    this.patch({ problem });
    if (problem === 'signInAgain' && !signal.aborted) this.onSessionEnded();
    // A lost answer can hide a move that was made.
    else if (!signal.aborted) await this.load();
    this.patch({ moving: null });
  };

  dispose(): void {
    this.abort.abort();
  }

  private patch(change: Partial<BoardState>): void {
    if (!this.abort.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}
