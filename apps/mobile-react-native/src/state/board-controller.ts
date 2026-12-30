import {
  type BoardTask,
  type TaskBoard,
  TaskError,
  type TaskFailure,
  type TaskList,
  type TaskService,
} from '../data/task-api';
import { inBoardOrder, inListOrder } from './board-order';
import { Store } from './store';

export interface BoardState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Null until they were read. They stay while they are read again. */
  readonly lists: readonly TaskList[] | null;
  /** In order within each list, and not all of them while `hasMore` is true. */
  readonly tasks: readonly BoardTask[];
  readonly hasMore: boolean;
  /** The task that is on its way to another list. */
  readonly moving: string | null;
  /** Why the last move did not go through. */
  readonly problem: TaskFailure | 'movedElsewhere' | 'listClosed' | null;
}

/** The server sends 50 tasks at a time. More are read when asked for. */
const PAGES_AT_ONCE = 4;

const failureOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** One open board. Nothing is sent or shown once `dispose` was called. */
export class BoardController extends Store<BoardState> {
  private readonly abort = new AbortController();
  private run = 0;
  /** How many pages the board has, as far as they were read. */
  private pages = 0;
  /** Where the tasks that were not read begin. */
  private rest: string | null = null;

  constructor(
    private readonly service: TaskService,
    private readonly workspaceId: string,
    readonly board: TaskBoard,
    /** The server also has tasks of other workspaces for a personal board. */
    readonly personal: boolean,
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

  /** So large that it is not read again every minute. */
  get isLarge(): boolean {
    return this.pages > 1;
  }

  /** Reads the board again, unless a move is about to do that. */
  readonly sync = async (): Promise<void> => {
    if (!this.getSnapshot().moving) await this.load();
  };

  readonly dismissProblem = (): void => this.patch({ problem: null });

  readonly loadMore = async (): Promise<void> => {
    const { load, tasks, lists } = this.getSnapshot();
    const { rest } = this;
    if (!rest || !lists || load === 'loading') return;
    await this.reading(async (current) => {
      const more = await this.pagesFrom(rest, PAGES_AT_ONCE, current);
      if (!current()) return;
      this.show(lists, [...tasks, ...more.tasks], {
        rest: more.rest,
        count: this.pages + more.count,
      });
    });
  };

  private load(): Promise<void> {
    return this.reading(async (current) => {
      const wanted = Math.max(this.pages, PAGES_AT_ONCE);
      const [lists, first] = await Promise.all([
        this.service.allLists(
          this.workspaceId,
          this.board.id,
          this.abort.signal
        ),
        this.pagesFrom(null, 1, current),
      ]);
      if (!current()) return;
      // Nobody has to wait for the rest of a large board.
      if (!this.getSnapshot().lists) this.show(lists, first.tasks, first);
      const others = first.rest
        ? await this.pagesFrom(first.rest, wanted - 1, current)
        : { tasks: [], rest: null, count: 0 };
      if (!current()) return;
      this.show(lists, [...first.tasks, ...others.tasks], {
        rest: others.rest,
        count: first.count + others.count,
      });
    });
  }

  private show(
    lists: readonly TaskList[],
    tasks: readonly BoardTask[],
    { rest, count }: { rest: string | null; count: number }
  ): void {
    this.rest = rest;
    this.pages = count;
    // A task that changes meanwhile can come twice.
    const byId = new Map(tasks.map((task) => [task.id, task]));
    this.patch({
      lists: inBoardOrder(lists),
      tasks: inListOrder([...byId.values()], lists),
      hasMore: rest !== null,
    });
  }

  /** Only the last read that was started may change what is shown. */
  private async reading(
    read: (current: () => boolean) => Promise<void>
  ): Promise<void> {
    const run = ++this.run;
    const { signal } = this.abort;
    const current = () => !signal.aborted && run === this.run;
    this.patch({ load: 'loading' });
    try {
      await read(current);
      if (current()) this.patch({ load: 'ready', failure: null });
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

  private async pagesFrom(
    start: string | null,
    most: number,
    current: () => boolean
  ) {
    const tasks: BoardTask[] = [];
    let rest = start;
    let count = 0;
    do {
      const answer = await this.service.boardTasks(
        this.workspaceId,
        this.board.id,
        rest,
        this.abort.signal
      );
      tasks.push(...answer.tasks);
      rest = answer.next;
      count++;
    } while (rest && count < most && current());
    return { tasks, rest, count };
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
    if (
      moving ||
      this.board.viewOnly ||
      signal.aborted ||
      !shown ||
      shown.listId === listId
    )
      return;
    this.patch({ moving: taskId, problem: null });
    let problem: BoardState['problem'] = null;
    try {
      const now = await this.service.task(this.workspaceId, taskId, signal);
      if (now.deleted) throw new TaskError('gone');
      if (now.listId === shown.listId) {
        await this.service
          .update(this.workspaceId, taskId, { list_id: listId }, signal)
          .catch((error: unknown) => {
            // The list is all that was sent.
            if (failureOf(error) === 'refused') problem = 'listClosed';
            else throw error;
          });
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
