import {
  type TaskBoard,
  type TaskDetail,
  TaskError,
  type TaskFailure,
  type TaskList,
  type TaskService,
} from '../data/task-api';
import { Store } from './store';
import {
  compare,
  draftOf,
  dueDateOf,
  emptyDraft,
  isChanged,
  rebase,
  storedDescription,
  type TaskDraft,
  type TaskField,
  withDraft,
} from './task-draft';

/** What a new task's form needs to know, or which task it changes. */
export type TaskFormTarget = {
  readonly workspaceId: string;
  readonly userId: string;
  /** A personal workspace lists its own tasks without an assignee. */
  readonly personal: boolean;
  /** Null for a new task. */
  readonly taskId: string | null;
};

export interface TaskConflict {
  readonly fields: readonly TaskField[];
  readonly now: TaskDetail;
}

export interface TaskFormState {
  readonly mode: 'create' | 'edit';
  readonly load: 'loading' | 'ready' | 'failed';
  readonly loadFailure: TaskFailure | 'done' | null;
  readonly draft: TaskDraft;
  readonly dirty: boolean;
  readonly boards: readonly TaskBoard[];
  /** The lists the person can choose from on the chosen board. */
  readonly lists: readonly TaskList[];
  readonly listsLoad: 'idle' | 'loading' | 'failed';
  readonly saving: boolean;
  readonly failure: TaskFailure | null;
  readonly conflict: TaskConflict | null;
}

const errorOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** Where new work goes, as in `apps/mobile`. */
export const isOpenList = ({ status }: TaskList): boolean =>
  status === 'active' || status === 'not_started';

/**
 * One open task form. It keeps what was typed until the server confirmed it,
 * and stops for good when `dispose` is called: nothing is sent after that.
 */
export class TaskFormController extends Store<TaskFormState> {
  private readonly abort = new AbortController();
  /** The task as it was when the person began to change it. */
  private base: TaskDetail | null = null;
  /** One ID for this new task, however often it is sent. */
  private newId: string | null = null;
  /** Every version of the new task that was sent under that ID. */
  private sent: TaskDraft[] = [];
  private start: TaskDraft = emptyDraft;
  private listsRun = 0;
  private saves = 0;
  private createdUnconfirmed = false;

  constructor(
    private readonly service: TaskService,
    private readonly target: TaskFormTarget,
    /** `assigned` is false when the new task is not this person's. */
    private readonly onSaved: (result: { assigned: boolean }) => void
  ) {
    super({
      mode: target.taskId ? 'edit' : 'create',
      load: 'loading',
      loadFailure: null,
      draft: emptyDraft,
      dirty: false,
      boards: [],
      lists: [],
      listsLoad: 'idle',
      saving: false,
      failure: null,
      conflict: null,
    });
  }

  /** Closing this form can leave a change behind that the list lacks. */
  get mayHaveChanged(): boolean {
    return this.saves > 0;
  }

  /** The new task may exist although its creation was never completed. */
  get mayHaveCreated(): boolean {
    return this.createdUnconfirmed;
  }

  private get signal(): AbortSignal {
    return this.abort.signal;
  }

  dispose(): void {
    this.abort.abort();
  }

  readonly load = async (): Promise<void> => {
    if (this.getSnapshot().load === 'ready') return;
    this.patch({ load: 'loading', loadFailure: null });
    try {
      await (this.target.taskId
        ? this.loadTask(this.target.taskId)
        : this.loadBoards());
    } catch (error) {
      this.patch({ load: 'failed', loadFailure: errorOf(error) });
    }
  };

  private async loadBoards(): Promise<void> {
    const boards = await this.service.boards(
      this.target.workspaceId,
      this.signal
    );
    this.patch({ load: 'ready', boards });
    const [only] = boards;
    if (boards.length === 1 && only) await this.chooseBoard(only.id);
  }

  private async loadTask(taskId: string): Promise<void> {
    const { workspaceId } = this.target;
    const task = await this.service.task(workspaceId, taskId, this.signal);
    if (task.deleted) throw new TaskError('gone');
    if (task.completed) {
      this.patch({ load: 'failed', loadFailure: 'done' });
      return;
    }
    const lists = task.boardId
      ? await this.service.lists(workspaceId, task.boardId, this.signal)
      : [];
    const known = lists.some(({ id }) => id === task.listId);
    this.base = task;
    this.start = draftOf(task);
    this.patch({
      load: 'ready',
      draft: this.start,
      dirty: false,
      lists:
        known || !task.listId
          ? lists
          : [
              {
                id: task.listId,
                name: task.listName ?? '',
                status: task.listStatus,
              },
              ...lists,
            ],
    });
  }

  readonly change = (draft: TaskDraft): void => {
    if (this.getSnapshot().saving) return;
    this.patch({ draft, dirty: isChanged(this.start, draft), failure: null });
  };

  /** Selects the list at once when the board has only one for new work. */
  readonly chooseBoard = async (boardId: string): Promise<void> => {
    if (this.getSnapshot().saving) return;
    const run = ++this.listsRun;
    const { draft } = this.getSnapshot();
    this.change({ ...draft, boardId, listId: null });
    this.patch({ lists: [], listsLoad: 'loading' });
    try {
      const all = await this.service.lists(
        this.target.workspaceId,
        boardId,
        this.signal
      );
      if (run !== this.listsRun) return;
      const lists = all.filter(isOpenList);
      const [only] = lists;
      this.patch({ lists, listsLoad: 'idle' });
      if (lists.length === 1 && only) {
        const typed = this.getSnapshot();
        const next = { ...typed.draft, listId: only.id };
        // The app's own choice is nothing the person could lose.
        this.patch({ draft: next });
      }
    } catch {
      if (run === this.listsRun) this.patch({ listsLoad: 'failed' });
    }
  };

  readonly save = async (): Promise<void> => {
    const { saving, load, conflict } = this.getSnapshot();
    if (saving || load !== 'ready' || conflict) return;
    this.saves++;
    this.patch({ saving: true, failure: null });
    try {
      const result = this.base
        ? await this.update(this.base)
        : await this.create();
      if (this.signal.aborted) return;
      this.patch({ saving: false });
      if (result) this.onSaved(result);
    } catch (error) {
      this.patch({ saving: false, failure: errorOf(error) });
    }
  };

  /** Saves over the other person's version of the fields in the conflict. */
  readonly replaceTheirs = async (): Promise<void> => {
    const { conflict, draft } = this.getSnapshot();
    if (!conflict || !this.base) return;
    this.patch({
      draft: rebase(this.base, draft, conflict.now),
      conflict: null,
    });
    this.base = conflict.now;
    await this.save();
  };

  readonly keepEditing = (): void => this.patch({ conflict: null });

  private async create() {
    const { draft } = this.getSnapshot();
    if (!draft.listId) throw new TaskError('refused');
    const { workspaceId } = this.target;
    this.newId ??= this.service.newId();
    this.sent.push(draft);
    const created = await this.service
      .create(
        workspaceId,
        {
          id: this.newId,
          listId: draft.listId,
          name: draft.title.trim(),
          description: storedDescription(draft.description),
          priority: draft.priority,
          end_date: dueDateOf(draft),
        },
        this.signal
      )
      .catch((error: unknown) => {
        if (errorOf(error) === 'unconfirmed') this.createdUnconfirmed = true;
        throw error;
      });
    if (created.deleted) {
      // Created by an earlier try and deleted since. Saving again is a new task.
      this.newId = null;
      this.sent = [];
      this.createdUnconfirmed = false;
      throw new TaskError('gone');
    }
    if (!created.repeated) {
      return { assigned: await this.assign(created.id, []) };
    }
    return this.finishRepeated(created.id);
  }

  /**
   * An earlier try had created the task although its answer never came. What
   * was typed since then still has to be saved, as a change to that task.
   */
  private async finishRepeated(taskId: string) {
    const { workspaceId } = this.target;
    const now = await this.service.task(workspaceId, taskId, this.signal);
    const first =
      this.sent.find((draft) => !isChanged(draftOf(now), draft)) ??
      this.sent[0] ??
      this.getSnapshot().draft;
    this.base = withDraft(now, first);
    return this.update(this.base, now);
  }

  /** Null when the person has to decide about a conflict first. */
  private async update(base: TaskDetail, read?: TaskDetail) {
    const { workspaceId } = this.target;
    const now =
      read ?? (await this.service.task(workspaceId, base.id, this.signal));
    if (now.deleted) throw new TaskError('gone');
    const { draft } = this.getSnapshot();
    const { changes, conflicts } = compare(base, draft, now);
    if (conflicts.length > 0) {
      this.patch({ conflict: { fields: conflicts, now } });
      return null;
    }
    if (Object.keys(changes).length > 0) {
      await this.service.update(workspaceId, base.id, changes, this.signal);
    }
    return {
      assigned:
        this.newId === null || (await this.assign(base.id, now.assigneeIds)),
    };
  }

  /**
   * My Tasks of a team shows only the person's own tasks, and the server takes
   * no assignee together with an ID, so a new task is assigned in a second step.
   */
  private async assign(
    taskId: string,
    current: readonly string[]
  ): Promise<boolean> {
    const { personal, userId, workspaceId } = this.target;
    if (personal || current.length > 0) {
      return personal || current.includes(userId);
    }
    try {
      await this.service.update(
        workspaceId,
        taskId,
        { assignee_ids: [userId] },
        this.signal
      );
      return true;
    } catch {
      // The task itself is saved.
      return false;
    }
  }

  private patch(change: Partial<TaskFormState>): void {
    if (!this.signal.aborted) this.set({ ...this.getSnapshot(), ...change });
  }
}
