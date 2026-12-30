import {
  type TaskDetail,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import type { TaskFamily } from '../features/tasks/subtasks';
import { Store } from './store';
import { isOpenList } from './task-form-controller';

export interface SubtasksProblem {
  readonly failure: TaskFailure;
  /** The new task exists, but not below this one. */
  readonly unlinked: boolean;
}

export interface SubtasksState {
  readonly load: 'loading' | 'ready' | 'failed';
  readonly failure: TaskFailure | null;
  /** Stays while it is read again. */
  readonly family: TaskFamily | null;
  /** The title of the next subtask, kept until the server has it. */
  readonly title: string;
  /** A change is on its way. */
  readonly busy: boolean;
  /** Why the last change did not go through. */
  readonly problem: SubtasksProblem | null;
}

/** A new subtask on its way. The server takes it in two steps. */
interface NewSubtask {
  readonly id: string;
  /** The title the server has, once it has the task. */
  created: string | null;
  linkSent: boolean;
}

const failureOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/**
 * The subtasks of one open task. A subtask is a task of its own on the same
 * board, linked to its parent. Nothing is sent once `signal` is aborted.
 */
export class SubtasksController extends Store<SubtasksState> {
  private run = 0;
  private next: NewSubtask | null = null;
  /** The list each subtask was in before this page marked it done. */
  private readonly movedFrom = new Map<string, string>();
  private sent = false;

  constructor(
    private readonly service: TaskService,
    private readonly parent: {
      readonly id: string;
      readonly workspaceId: string;
    },
    private readonly signal: AbortSignal,
    private readonly onSessionEnded: () => void
  ) {
    super({
      load: 'loading',
      failure: null,
      family: null,
      title: '',
      busy: false,
      problem: null,
    });
  }

  /** The task list can lack a change that was made here. */
  get mayHaveChanged(): boolean {
    return this.sent;
  }

  /** A new task that may exist without being shown as a subtask. */
  get leftBehind(): { id: string; notice: 'maybeCreated' } | null {
    return this.next && { id: this.next.id, notice: 'maybeCreated' };
  }

  readonly load = async (): Promise<void> => {
    const run = ++this.run;
    this.patch({ load: 'loading' });
    try {
      const family = await this.read();
      if (run !== this.run) return;
      this.patch({ load: 'ready', failure: null, family });
      if (!this.getSnapshot().busy) this.settle(family);
    } catch (error) {
      if (run !== this.run) return;
      const failure = failureOf(error);
      this.patch({
        load: 'failed',
        failure,
        // What the person may no longer read does not stay on the screen.
        ...((failure === 'gone' || failure === 'forbidden') && {
          family: null,
        }),
      });
      this.endSession(failure);
    }
  };

  /**
   * Whether the typed subtask turned out to be there although an answer was
   * lost. If another title is typed by now, that one is a subtask of its own.
   */
  private settle({ childTasks }: TaskFamily): boolean {
    const { next } = this;
    if (!next || !childTasks.some(({ id }) => id === next.id)) return false;
    this.next = null;
    const { title, problem } = this.getSnapshot();
    const added = next.created === title.trim();
    this.patch({
      title: added ? '' : title,
      problem: problem?.unlinked ? null : problem,
    });
    return added;
  }

  readonly type = (title: string): void => {
    if (!this.getSnapshot().busy) this.patch({ title, problem: null });
  };

  /**
   * Creates the typed subtask. The task keeps one ID however often it is tried,
   * and a link that may exist is looked up before it is made again.
   */
  readonly add = (parent: TaskDetail): Promise<void> => {
    const title = this.getSnapshot().title.trim();
    if (!title) return Promise.resolve();
    return this.change(async () => {
      if (this.next?.linkSent && this.settle(await this.read())) return;
      await this.create(parent, title);
      await this.link();
      this.next = null;
      this.patch({ title: '' });
    }, true);
  };

  private async create(parent: TaskDetail, title: string): Promise<void> {
    const { service, signal } = this;
    const { workspaceId } = this.parent;
    const known = this.next;
    if (known?.created != null) {
      if (known.created !== title) await this.rename(known, title);
      return;
    }
    const listId = await this.listFor(parent);
    const next: NewSubtask = known ?? {
      id: service.newId(),
      created: null,
      linkSent: false,
    };
    const task = {
      id: next.id,
      listId,
      name: title,
      description: null,
      priority: null,
      end_date: null,
    };
    const answer = await service
      .create(workspaceId, task, signal, (sent) => {
        if (sent) this.next = next;
      })
      .catch((error: unknown) => {
        const failure = failureOf(error);
        // Any other answer to the first try says that it made nothing.
        if (
          !known &&
          failure !== 'unconfirmed' &&
          failure !== 'idUnavailable' &&
          failure !== 'stopped'
        ) {
          this.next = null;
        }
        throw error;
      });
    if (answer.deleted) {
      // Created by an earlier try and deleted since. The next try is a new one.
      this.next = null;
      throw new TaskError('gone');
    }
    next.created = title;
    if (!answer.repeated) return;
    const now = await service
      .task(workspaceId, next.id, signal)
      .catch((error: unknown) => {
        next.created = null;
        throw error;
      });
    next.created = now.title;
    if (now.title !== title) await this.rename(next, title);
  }

  private async rename(next: NewSubtask, title: string): Promise<void> {
    await this.service.update(
      this.parent.workspaceId,
      next.id,
      { name: title },
      this.signal
    );
    next.created = title;
  }

  private async link(): Promise<void> {
    const { next } = this;
    if (!next) return;
    next.linkSent = true;
    const { id, workspaceId } = this.parent;
    await this.service.linkSubtask(workspaceId, id, next.id, this.signal);
  }

  /** New work goes to the parent's list, or to the first one for open work. */
  private async listFor(parent: TaskDetail): Promise<string> {
    const { listId, listStatus, boardId } = parent;
    if (listId && isOpenList({ id: listId, name: '', status: listStatus })) {
      return listId;
    }
    const open = (await this.lists(boardId)).find(isOpenList);
    if (!open) throw new TaskError('noList');
    return open.id;
  }

  /**
   * Marks a subtask done or not done. Done moves it to the first done list of
   * its board; where there is none, the task itself is marked.
   */
  readonly complete = (childId: string, completed: boolean): Promise<void> =>
    this.change(async () => {
      const { service, signal, movedFrom } = this;
      const { workspaceId } = this.parent;
      const now = await service.task(workspaceId, childId, signal);
      if (now.deleted) throw new TaskError('gone');
      const status = now.listStatus;
      const isOpen = isOpenList({ id: '', name: '', status });
      const save = (changes: { list_id: string } | { completed: boolean }) =>
        service.update(workspaceId, childId, changes, signal);
      if (!completed) {
        if (isOpen) return save({ completed });
        const open = (await this.lists(now.boardId)).filter(isOpenList);
        const earlier = movedFrom.get(childId);
        const target = open.find(({ id }) => id === earlier) ?? open[0];
        if (!target) throw new TaskError('noList');
        return save({ list_id: target.id });
      }
      const done =
        status === 'done' || status === 'closed'
          ? undefined
          : (await this.lists(now.boardId)).find(
              (list) => list.status === 'done'
            );
      if (!done) return save({ completed });
      if (now.listId && isOpen) movedFrom.set(childId, now.listId);
      return save({ list_id: done.id });
    });

  private lists(boardId: string | null) {
    return boardId
      ? this.service.lists(this.parent.workspaceId, boardId, this.signal)
      : Promise.resolve([]);
  }

  private read(): Promise<TaskFamily> {
    const { id, workspaceId } = this.parent;
    return this.service.family(workspaceId, id, this.signal);
  }

  /** One change at a time. Afterwards the server says what came of it. */
  private async change(
    action: () => Promise<void>,
    adding = false
  ): Promise<void> {
    if (this.getSnapshot().busy || this.signal.aborted) return;
    this.sent = true;
    this.patch({ busy: true, problem: null });
    let failure: TaskFailure | null = null;
    try {
      await action();
    } catch (error) {
      failure = failureOf(error);
      this.patch({
        problem: { failure, unlinked: adding && this.next?.created != null },
      });
    }
    this.patch({ busy: false });
    if (failure === 'signInAgain') this.endSession(failure);
    else if (!this.signal.aborted) await this.load();
  }

  private endSession(failure: TaskFailure): void {
    if (failure === 'signInAgain' && !this.signal.aborted) {
      this.onSessionEnded();
    }
  }

  private patch(change: Partial<SubtasksState>): void {
    if (!this.signal.aborted) this.set({ ...this.getSnapshot(), ...change });
  }
}
