import {
  type TaskDetail,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import { CommentsController } from './comments-controller';
import { Store } from './store';
import { SubtasksController } from './subtasks-controller';

/** A task, and the workspace its board belongs to. */
export interface TaskRef {
  readonly id: string;
  /** Null when it is the one on the screen. */
  readonly workspaceId: string | null;
}

export interface TaskDetailState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Stays while it is read again. */
  readonly task: TaskDetail | null;
}

/** One open task. Nothing is sent or shown once `dispose` was called. */
export class TaskDetailController extends Store<TaskDetailState> {
  readonly subtasks: SubtasksController;
  readonly comments: CommentsController;
  private readonly abort = new AbortController();
  private run = 0;

  constructor(
    private readonly service: TaskService,
    readonly ref: TaskRef & { readonly workspaceId: string },
    userId: string,
    private readonly onSessionEnded: () => void,
    /** Its board is shared with this person to look at only. */
    readonly viewOnly = false
  ) {
    super({ load: 'loading', failure: null, task: null });
    this.subtasks = new SubtasksController(
      service,
      ref,
      this.abort.signal,
      onSessionEnded
    );
    this.comments = new CommentsController(
      service,
      ref,
      userId,
      this.abort.signal,
      onSessionEnded
    );
  }

  readonly load = async (): Promise<void> => {
    // A change of a subtask reads them again itself.
    const { subtasks } = this;
    await Promise.all([
      this.loadTask(),
      this.comments.load(),
      !subtasks.getSnapshot().busy && subtasks.load(),
    ]);
  };

  private async loadTask(): Promise<void> {
    const run = ++this.run;
    const { signal } = this.abort;
    const current = () => !signal.aborted && run === this.run;
    this.patch({ load: 'loading' });
    try {
      const { id, workspaceId } = this.ref;
      const task = await this.service.task(workspaceId, id, signal);
      if (!current()) return;
      if (task.deleted) throw new TaskError('gone');
      this.patch({ load: 'ready', failure: null, task });
    } catch (error) {
      if (!current()) return;
      const failure =
        error instanceof TaskError ? error.failure : 'unavailable';
      this.patch({
        load: 'failed',
        failure,
        // What the person may no longer read does not stay on the screen.
        ...((failure === 'gone' || failure === 'forbidden') && { task: null }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  }

  /** Something is typed that leaving would lose. */
  get unsaved(): boolean {
    const { title } = this.subtasks.getSnapshot();
    return title.trim() !== '' || this.comments.unsaved;
  }

  dispose(): void {
    this.abort.abort();
  }

  private patch(change: Partial<TaskDetailState>): void {
    if (!this.abort.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}
