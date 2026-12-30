import {
  type TaskBoard,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import { BoardController } from './board-controller';
import { Store } from './store';

export interface BoardsState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Null until they were read. They stay while they are read again. */
  readonly boards: readonly TaskBoard[] | null;
  readonly open: BoardController | null;
}

/** The boards of one workspace. Nothing happens once `dispose` was called. */
export class BoardsController extends Store<BoardsState> {
  private readonly abort = new AbortController();
  private run = 0;

  constructor(
    private readonly service: TaskService,
    private readonly workspaceId: string,
    private readonly personal: boolean,
    private readonly onSessionEnded: () => void
  ) {
    super({ load: 'loading', failure: null, boards: null, open: null });
  }

  readonly load = async (): Promise<void> => {
    const run = ++this.run;
    const { signal } = this.abort;
    const current = () => !signal.aborted && run === this.run;
    this.patch({ load: 'loading' });
    try {
      const boards = await this.service.boards(this.workspaceId, signal);
      if (current()) this.patch({ load: 'ready', failure: null, boards });
    } catch (error) {
      if (!current()) return;
      const failure =
        error instanceof TaskError ? error.failure : 'unavailable';
      this.patch({
        load: 'failed',
        failure,
        ...(failure === 'forbidden' && { boards: null }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  };

  readonly openBoard = (board: TaskBoard): void => {
    if (this.abort.signal.aborted) return;
    this.closeBoard();
    this.patch({
      open: new BoardController(
        this.service,
        this.workspaceId,
        board,
        this.personal,
        this.onSessionEnded
      ),
    });
  };

  readonly closeBoard = (): void => {
    const { open } = this.getSnapshot();
    if (!open) return;
    open.dispose();
    this.patch({ open: null });
  };

  dispose(): void {
    this.getSnapshot().open?.dispose();
    this.abort.abort();
  }

  private patch(change: Partial<BoardsState>): void {
    if (!this.abort.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}
