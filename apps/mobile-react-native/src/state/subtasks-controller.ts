import {
  type TaskDetail,
  TaskError,
  type TaskFailure,
  type TaskService,
} from '../data/task-api';
import type { TaskFamily } from '../features/tasks/subtasks';
import { Store } from './store';
import { completionList, isOpenList } from './task-form-controller';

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
  /** Another new subtask that is not here yet, or may not be. */
  readonly left: Pick<NewSubtask, 'title' | 'created'> | null;
}

/** A new subtask on its way. The server takes it in two steps. */
interface NewSubtask {
  readonly id: string;
  readonly title: string;
  /** The server has the task. */
  created: boolean;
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
  /** The new subtasks that the server has not confirmed as such. */
  private waiting: readonly NewSubtask[] = [];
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
      left: null,
    });
  }

  /** The task list can lack a change that was made here. */
  get mayHaveChanged(): boolean {
    return this.sent;
  }

  /** The new tasks that may exist without being shown as subtasks. */
  get leftBehind(): readonly { id: string; notice: 'maybeCreated' }[] {
    return this.waiting.map(({ id }) => ({ id, notice: 'maybeCreated' }));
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

  private waitingFor(title: string): NewSubtask | undefined {
    return this.waiting.find((task) => task.title === title);
  }

  private forget(gone: (task: NewSubtask) => boolean): void {
    this.waiting = this.waiting.filter((task) => !gone(task));
  }

  /** Whether the typed subtask turned out to be there after a lost answer. */
  private settle({ childTasks }: TaskFamily): boolean {
    const { title, problem } = this.getSnapshot();
    const typed = this.waitingFor(title.trim());
    const there = new Set(childTasks.map(({ id }) => id));
    this.forget(({ id }) => there.has(id));
    const added = typed !== undefined && there.has(typed.id);
    this.patch(
      added
        ? { title: '', problem: problem?.unlinked ? null : problem }
        : // `left` can have changed.
          {}
    );
    return added;
  }

  readonly type = (title: string): void => {
    if (!this.getSnapshot().busy) this.patch({ title, problem: null });
  };

  /**
   * Creates the typed subtask. A title that is tried again keeps its ID, and a
   * link that may exist is looked up before it is made again. Another title is
   * another subtask.
   */
  readonly add = (parent: TaskDetail): Promise<void> => {
    const title = this.getSnapshot().title.trim();
    if (!title) return Promise.resolve();
    return this.change(async () => {
      if (this.waitingFor(title)?.linkSent && this.settle(await this.read())) {
        return;
      }
      const next = await this.create(parent, title);
      await this.link(next);
      this.forget((task) => task === next);
      this.patch({ title: '' });
    }, true);
  };

  private async link(next: NewSubtask): Promise<void> {
    const { service, signal } = this;
    const { id, workspaceId } = this.parent;
    next.linkSent = true;
    try {
      await service.linkSubtask(workspaceId, id, next.id, signal);
    } catch (error) {
      if (failureOf(error) === 'gone') {
        const deleted = await service.task(workspaceId, next.id, signal).then(
          (task) => task.deleted,
          (reason: unknown) => failureOf(reason) === 'gone'
        );
        // The next try then makes a new one.
        if (deleted) this.forget((task) => task === next);
      }
      throw error;
    }
  }

  private async create(parent: TaskDetail, title: string): Promise<NewSubtask> {
    const { service, signal } = this;
    const known = this.waitingFor(title);
    if (known?.created) return known;
    const listId = await this.listFor(parent);
    const next: NewSubtask = known ?? {
      id: service.newId(),
      title,
      created: false,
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
    const { deleted } = await service
      .create(this.parent.workspaceId, task, signal, (sent) => {
        if (sent && !this.waiting.includes(next)) {
          this.waiting = [...this.waiting, next];
        }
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
          this.forget((task) => task === next);
        }
        throw error;
      });
    if (deleted) {
      // Created by an earlier try and deleted since. The next try is a new one.
      this.forget((task) => task === next);
      throw new TaskError('gone');
    }
    next.created = true;
    return next;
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
   * Marks a subtask done or not done. Done moves it to its board's list for
   * done tasks; where there is none, the task itself is marked.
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
          : completionList(await this.lists(now.boardId));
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
      const typed = this.waitingFor(this.getSnapshot().title.trim());
      this.patch({
        problem: { failure, unlinked: adding && typed?.created === true },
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
    if (this.signal.aborted) return;
    const next = { ...this.getSnapshot(), ...change };
    const typed = next.title.trim();
    this.set({
      ...next,
      left: this.waiting.find(({ title }) => title !== typed) ?? null,
    });
  }
}
