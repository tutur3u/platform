import {
  type TaskComments,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import { Store } from './store';

export interface CommentsState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Null until they were read. They stay while they are read again. */
  readonly comments: TaskComments | null;
}

const failureOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** The comments of one open task. Nothing is sent once `signal` is aborted. */
export class CommentsController extends Store<CommentsState> {
  /** What is typed and not sent, also while another page is above the task. */
  draft = '';
  /** A comment is on its way. */
  adding = false;
  private run = 0;
  /** A comment without an answer, and the ones that were there before it. */
  private unanswered: { body: string; before: ReadonlySet<string> } | null =
    null;

  constructor(
    private readonly service: TaskService,
    private readonly task: {
      readonly id: string;
      readonly workspaceId: string;
    },
    private readonly userId: string,
    private readonly signal: AbortSignal,
    private readonly onSessionEnded: () => void
  ) {
    super({ load: 'loading', failure: null, comments: null });
  }

  readonly load = async (): Promise<void> => {
    const run = ++this.run;
    this.patch({ load: 'loading' });
    try {
      const comments = await this.read();
      if (run !== this.run) return;
      this.patch({ load: 'ready', failure: null, comments });
    } catch (error) {
      if (run !== this.run) return;
      const failure = failureOf(error);
      this.patch({
        load: 'failed',
        failure,
        // What the person may no longer read does not stay on the screen.
        ...((failure === 'gone' || failure === 'forbidden') && {
          comments: null,
        }),
      });
      this.endSession(failure);
    }
  };

  /**
   * Adds a comment; null once it is there. After a lost answer the comments are
   * read before the same text is sent again.
   */
  readonly add = async (body: string): Promise<TaskFailure | null> => {
    if (this.adding || this.signal.aborted) return 'stopped';
    this.adding = true;
    try {
      if (this.unanswered?.body === body && (await this.hasArrived())) {
        return null;
      }
      const { comments } = this.getSnapshot();
      const before = new Set(comments?.map(({ id }) => id));
      const { id, workspaceId } = this.task;
      try {
        await this.service.addComment(workspaceId, id, body, this.signal);
      } catch (error) {
        if (failureOf(error) !== 'unconfirmed') throw error;
        this.unanswered = { body, before };
        if (await this.hasArrived().catch(() => false)) return null;
        throw error;
      }
      this.unanswered = null;
      await this.load();
      return null;
    } catch (error) {
      const failure = failureOf(error);
      this.endSession(failure);
      return failure;
    } finally {
      this.adding = false;
    }
  };

  private async hasArrived(): Promise<boolean> {
    const { unanswered } = this;
    if (!unanswered) return false;
    const run = ++this.run;
    const comments = await this.read();
    if (run === this.run) {
      this.patch({ load: 'ready', failure: null, comments });
    }
    const { body, before } = unanswered;
    const arrived = comments.some(
      (comment) =>
        !before.has(comment.id) &&
        comment.author?.id === this.userId &&
        comment.body === body
    );
    if (arrived) this.unanswered = null;
    return arrived;
  }

  private read(): Promise<TaskComments> {
    const { id, workspaceId } = this.task;
    return this.service.comments(workspaceId, id, this.signal);
  }

  private endSession(failure: TaskFailure): void {
    if (failure === 'signInAgain' && !this.signal.aborted) {
      this.onSessionEnded();
    }
  }

  private patch(change: Partial<CommentsState>): void {
    if (!this.signal.aborted) this.set({ ...this.getSnapshot(), ...change });
  }
}
