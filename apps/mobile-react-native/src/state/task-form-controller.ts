import {
  type TaskBoard,
  type TaskChanges,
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
  withArrived,
  withChanges,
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
  /** The other changes are saved, so closing loses the description alone. */
  readonly onlyDescription: boolean;
  readonly boards: readonly TaskBoard[];
  /** The lists the person can choose from on the chosen board. */
  readonly lists: readonly TaskList[];
  readonly listsLoad: 'idle' | 'loading' | 'failed';
  readonly saving: boolean;
  /** `boardChanged`: the chosen list was of a board the task has left. */
  readonly failure: TaskFailure | 'descriptionKept' | 'boardChanged' | null;
  readonly conflict: TaskConflict | null;
}

/** What the person has to know about a task that the list does not show. */
export type TaskNotice =
  /** It exists, but is not this person's. */
  | 'notAssigned'
  /** It may exist: the server never confirmed it. */
  | 'maybeCreated'
  /** It is saved, but due later than My Tasks reaches. */
  | 'dueLater'
  /** The same, but the server never confirmed the change. */
  | 'maybeDueLater';

/** The least that My Tasks looks ahead: 7 days, to the end of the last one. */
const LIST_REACH_MS = 7 * 24 * 60 * 60 * 1000;

const isDueLater = (due: Date | null): boolean =>
  due !== null && due.getTime() > Date.now() + LIST_REACH_MS;

const errorOf = (error: unknown): TaskFailure =>
  error instanceof TaskError ? error.failure : 'unavailable';

/** Where new work goes, as in `apps/mobile`. */
export const isOpenList = ({ status }: TaskList): boolean =>
  status === 'active' || status === 'not_started';

/** Where done tasks go: the first done list, or else the first closed one. */
export const completionList = (
  lists: readonly TaskList[]
): TaskList | undefined =>
  lists.find(({ status }) => status === 'done') ??
  lists.find(({ status }) => status === 'closed');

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
  /** Changes that left without an answer, so each may have been made. */
  private unanswered: TaskChanges[] = [];
  private listsRun = 0;
  private saves = 0;
  /** A request that creates the task has left, and has no answer yet. */
  private creating = false;
  private left: { id: string; notice: TaskNotice } | null = null;

  constructor(
    private readonly service: TaskService,
    private readonly target: TaskFormTarget,
    private readonly onSaved: () => void,
    private readonly onSessionEnded: () => void
  ) {
    super({
      mode: target.taskId ? 'edit' : 'create',
      load: 'loading',
      loadFailure: null,
      draft: emptyDraft,
      dirty: false,
      onlyDescription: false,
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

  /** What to say once this form is closed, if the list lacks the task. */
  get leftBehind(): { id: string; notice: TaskNotice } | null {
    return this.creating && this.newId
      ? { id: this.newId, notice: 'maybeCreated' }
      : this.left;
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
      const loadFailure = errorOf(error);
      this.patch({ load: 'failed', loadFailure });
      this.endSession(loadFailure);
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
    const lists = await this.listsAround(task);
    this.base = task;
    this.start = draftOf(task);
    this.patch({
      load: 'ready',
      draft: this.start,
      dirty: false,
      lists,
    });
  }

  /** The lists of the task's board, with its own even if that is archived. */
  private async listsAround(task: TaskDetail): Promise<readonly TaskList[]> {
    const { boardId, listId, listName, listStatus } = task;
    const lists = boardId
      ? await this.service.lists(this.target.workspaceId, boardId, this.signal)
      : [];
    return !listId || lists.some(({ id }) => id === listId)
      ? lists
      : [{ id: listId, name: listName ?? '', status: listStatus }, ...lists];
  }

  /**
   * Somebody moved the task to another board: takes over that board, its lists
   * and the task's list there. False when the person had chosen a list of the
   * earlier board, which they have to choose anew.
   */
  private async followBoard(
    base: TaskDetail,
    now: TaskDetail
  ): Promise<boolean> {
    const lists = await this.listsAround(now);
    const { draft } = this.getSnapshot();
    const { boardId, listId } = now;
    this.base = { ...base, boardId, listId };
    this.start = { ...this.start, boardId, listId };
    this.patch({
      lists,
      listsLoad: 'idle',
      ...this.unsaved({ ...draft, boardId, listId }),
    });
    return draft.listId === base.listId || draft.listId === listId;
  }

  readonly change = (draft: TaskDraft): void => {
    if (this.getSnapshot().saving) return;
    this.patch({ ...this.unsaved(draft), failure: null });
  };

  private unsaved(draft: TaskDraft) {
    const { start } = this;
    const { description } = draft;
    return {
      draft,
      // The server may have a change that the draft has taken back.
      dirty: this.unanswered.length > 0 || isChanged(start, draft),
      // Text over formatting exists only after the rest was saved.
      onlyDescription:
        start.description === null &&
        description !== null &&
        !isChanged({ ...start, description }, draft),
    };
  }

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
    } catch (error) {
      if (run !== this.listsRun) return;
      this.patch({ listsLoad: 'failed' });
      this.endSession(errorOf(error));
    }
  };

  readonly save = async (): Promise<void> => {
    const { saving, load, conflict } = this.getSnapshot();
    if (saving || load !== 'ready' || conflict) return;
    this.saves++;
    this.patch({ saving: true, failure: null });
    try {
      const saved = this.base
        ? await this.update(this.base)
        : await this.create();
      if (this.signal.aborted) return;
      this.patch({ saving: false });
      if (saved) this.onSaved();
    } catch (error) {
      const failure = errorOf(error);
      this.patch({ saving: false, failure });
      this.endSession(failure);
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
    const { workspaceId, personal } = this.target;
    this.newId ??= this.service.newId();
    const id = this.newId;
    this.sent.push(draft);
    const created = await this.service
      .create(
        workspaceId,
        {
          id,
          listId: draft.listId,
          name: draft.title.trim(),
          description: storedDescription(draft.description),
          priority: draft.priority,
          end_date: dueDateOf(draft),
        },
        this.signal,
        (sent) => {
          this.creating = sent;
        }
      )
      .catch((error: unknown) => {
        const failure = errorOf(error);
        if (failure === 'unconfirmed' || failure === 'idUnavailable') {
          this.left = { id, notice: 'maybeCreated' };
        }
        throw error;
      })
      .finally(() => {
        this.creating = false;
      });
    if (created.deleted) {
      // Created by an earlier try and deleted since. Saving again is a new task.
      this.newId = null;
      this.sent = [];
      this.left = null;
      throw new TaskError('gone');
    }
    // Until the rest is done, too.
    this.left = { id, notice: personal ? 'maybeCreated' : 'notAssigned' };
    if (!created.repeated) {
      const due = dueDateOf(draft);
      this.finish(id, due ? new Date(due) : null, await this.assign(id, []));
      return true;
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

  private finish(id: string, due: Date | null, assigned: boolean): void {
    const notice = !assigned
      ? 'notAssigned'
      : isDueLater(due)
        ? 'dueLater'
        : null;
    this.left = notice && { id, notice };
  }

  /** False while something is left for the person to decide or to copy. */
  private async update(base: TaskDetail, read?: TaskDetail): Promise<boolean> {
    const { workspaceId } = this.target;
    const now =
      read ?? (await this.service.task(workspaceId, base.id, this.signal));
    if (now.deleted) throw new TaskError('gone');
    base = withArrived(base, this.unanswered, now);
    this.base = base;
    if (now.boardId !== base.boardId) {
      const kept = await this.followBoard(base, now);
      if (!kept) {
        this.patch({ failure: 'boardChanged' });
        return false;
      }
      base = this.base;
    }
    const { draft } = this.getSnapshot();
    const { changes, conflicts, descriptionKept } = compare(base, draft, now);
    if (conflicts.length > 0) {
      this.patch({ conflict: { fields: conflicts, now } });
      return false;
    }
    const saved = withChanges(now, changes);
    if (Object.keys(changes).length > 0) {
      await this.service
        .update(workspaceId, base.id, changes, this.signal)
        .catch((error: unknown) => {
          if (errorOf(error) === 'unconfirmed') {
            this.unanswered.push(changes);
            if (this.newId === null && isDueLater(saved.endDate)) {
              this.left = { id: base.id, notice: 'maybeDueLater' };
            }
          }
          throw error;
        });
    }
    this.unanswered = [];
    const assigned =
      this.newId === null || (await this.assign(base.id, now.assigneeIds));
    this.finish(base.id, saved.endDate, assigned);
    if (!descriptionKept) return true;
    // The rest is saved, and is no change to the task any more. Neither is what
    // somebody else changed in the meantime.
    this.base = saved;
    this.start = draftOf(saved);
    this.patch({
      ...this.unsaved(rebase(base, draft, saved)),
      failure: 'descriptionKept',
    });
    return false;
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

  private endSession(failure: TaskFailure): void {
    if (failure === 'signInAgain' && !this.signal.aborted) {
      this.onSessionEnded();
    }
  }

  private patch(change: Partial<TaskFormState>): void {
    if (!this.signal.aborted) this.set({ ...this.getSnapshot(), ...change });
  }
}
