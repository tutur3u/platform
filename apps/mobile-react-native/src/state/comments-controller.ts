import {
  type TaskComments,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import type { CommentEdit } from '../features/boards/TaskCommentsSection';
import { Store } from './store';

export interface CommentsState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Null until they were read. They stay while they are read again. */
  readonly comments: TaskComments | null;
  /** What is typed and not sent, also while another page is above the task. */
  readonly draft: string;
  /** A change is on its way. */
  readonly busy: boolean;
}

const failureOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** The comments of one open task. Nothing is sent once `signal` is aborted. */
export class CommentsController extends Store<CommentsState> {
  /** A changed comment that is not saved, kept as the draft is. */
  edit: CommentEdit | null = null;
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
    readonly userId: string,
    private readonly signal: AbortSignal,
    private readonly onSessionEnded: () => void
  ) {
    super({
      load: 'loading',
      failure: null,
      comments: null,
      draft: '',
      busy: false,
    });
  }

  get busy(): boolean {
    return this.getSnapshot().busy;
  }

  readonly type = (draft: string): void => this.patch({ draft });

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
  readonly add = (body: string): Promise<TaskFailure | null> =>
    this.change<never>(async () => {
      if (this.unanswered?.body === body && (await this.hasArrived())) {
        return this.type('');
      }
      const { comments } = this.getSnapshot();
      const before = new Set(comments?.map(({ id }) => id));
      const { id, workspaceId } = this.task;
      try {
        await this.service.addComment(workspaceId, id, body, this.signal);
      } catch (error) {
        if (failureOf(error) !== 'unconfirmed') throw error;
        this.unanswered = { body, before };
        if (await this.hasArrived().catch(() => false)) return this.type('');
        throw error;
      }
      this.unanswered = null;
      // Here, because the page that sent it can be gone by now.
      this.type('');
      await this.load();
    });

  /**
   * Changes a comment. If it says something else by now than when the change
   * began, the answer is that text, and only a try that knows it replaces it.
   */
  readonly save = (
    commentId: string,
    body: string
  ): Promise<TaskFailure | { readonly changedTo: string } | null> =>
    this.change<{ readonly changedTo: string }>(async () => {
      const known = this.edit?.baseline;
      await this.refresh();
      const now = this.find(commentId);
      if (!now) throw new TaskError('gone');
      if (now.body === body) {
        this.edit = null;
        return;
      }
      if (now.body !== known) return { changedTo: now.body };
      const { id, workspaceId } = this.task;
      await this.service
        .editComment(workspaceId, id, commentId, body, this.signal)
        .catch(async (error: unknown) => {
          if (failureOf(error) !== 'unconfirmed') throw error;
          await this.refresh().catch(() => undefined);
          if (this.find(commentId)?.body !== body) throw error;
        });
      this.edit = null;
      await this.load();
    });

  /** Deletes a comment. One that is not there any more counts as deleted. */
  readonly remove = (commentId: string): Promise<TaskFailure | null> =>
    this.change<never>(async () => {
      const { id, workspaceId } = this.task;
      await this.service
        .deleteComment(workspaceId, id, commentId, this.signal)
        .catch(async (error: unknown) => {
          const failure = failureOf(error);
          if (failure !== 'unconfirmed' && failure !== 'gone') throw error;
          const read = await this.refresh().then(
            () => true,
            () => false
          );
          if (!read || this.find(commentId)) throw error;
        });
      await this.load();
    });

  /** Something is typed that leaving would lose. */
  get unsaved(): boolean {
    const { edit } = this;
    const { draft } = this.getSnapshot();
    return (
      draft.trim() !== '' || (edit !== null && edit.draft !== edit.comment.body)
    );
  }

  private find(id: string) {
    return this.getSnapshot().comments?.find((comment) => comment.id === id);
  }

  /** One change at a time. Null once it is made. */
  private async change<T>(
    action: () => Promise<T | void>
  ): Promise<TaskFailure | T | null> {
    if (this.busy || this.signal.aborted) return 'stopped';
    this.patch({ busy: true });
    try {
      const outcome = (await action()) as T | undefined;
      return outcome ?? null;
    } catch (error) {
      const failure = failureOf(error);
      this.endSession(failure);
      return failure;
    } finally {
      this.patch({ busy: false });
    }
  }

  private async hasArrived(): Promise<boolean> {
    const { unanswered } = this;
    if (!unanswered) return false;
    const comments = await this.refresh();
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

  private async refresh(): Promise<TaskComments> {
    const run = ++this.run;
    const comments = await this.read();
    if (run === this.run) {
      this.patch({ load: 'ready', failure: null, comments });
    }
    return comments;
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
