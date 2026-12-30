import type { SecurityChallenge } from '../auth/security-check';
import type { TaskComment } from '../features/boards/taskHistoryTypes';
import type { LinkedTask, TaskFamily } from '../features/tasks/subtasks';
import type { TaskPriority } from '../features/tasks/types';
import {
  asNonEmptyTrimmedString,
  asUniqueIdList,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import { readPriority } from './account-api';
import {
  authorized,
  type AuthorizedOptions,
  joinUrl,
  NotSentError,
} from './authorized';
import { OfflineError, type RawResponse } from './request';

export type TaskFailure =
  /** The session ended, or the account needs its second step again. */
  | 'signInAgain'
  | 'forbidden'
  | 'rateLimited'
  /** Nothing was sent, or a read got no answer. */
  | 'offline'
  | 'unavailable'
  | 'malformed'
  /** A write left the phone without a clear answer, so it may have worked. */
  | 'unconfirmed'
  | 'securityCheck'
  /** The task, list or board is not there any more. */
  | 'gone'
  /** The list or workspace takes no more tasks. */
  | 'full'
  | 'refused'
  /** The new task's ID is in use, and the server does not say for what. */
  | 'idUnavailable'
  /** The board has no list a task could move to. */
  | 'noList'
  /** The account or workspace on screen changed. Nobody waits for this. */
  | 'stopped';

export class TaskError extends Error {
  constructor(readonly failure: TaskFailure) {
    super(`TaskError(${failure})`);
    this.name = 'TaskError';
  }
}

export interface TaskBoard {
  readonly id: string;
  readonly name: string;
  /** Shared with this person to look at only. */
  readonly viewOnly: boolean;
}

export interface TaskList {
  readonly id: string;
  readonly name: string;
  readonly status: string | null;
  /** A colour name, as in `BLUE`. */
  readonly color?: string | null;
  readonly position?: number | null;
  /** Its tasks can be seen, but it takes no others. */
  readonly archived?: boolean;
}

export interface TaskPerson {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl: string | null;
}

export interface TaskLabel {
  readonly id: string;
  readonly name: string;
  /** A colour name or a hex value, as the person chose it. */
  readonly color: string | null;
}

export interface TaskDetail {
  readonly id: string;
  readonly title: string;
  /** As stored: a TipTap document in JSON, or plain text. */
  readonly description: string | null;
  readonly priority: TaskPriority;
  readonly startDate: Date | null;
  readonly endDate: Date | null;
  readonly listId: string | null;
  readonly listName: string | null;
  readonly listStatus: string | null;
  readonly boardId: string | null;
  readonly boardName: string | null;
  readonly assigneeIds: readonly string[];
  readonly assignees: readonly TaskPerson[];
  readonly labels: readonly TaskLabel[];
  /**
   * As My Tasks sees it: by the list alone. A task can be marked as completed
   * and still be in an open list, where it counts as open.
   */
  readonly completed: boolean;
  readonly deleted: boolean;
}

/** A task as its board shows it. */
export type BoardTask = Pick<
  TaskDetail,
  'id' | 'title' | 'priority' | 'endDate' | 'listId' | 'assignees' | 'labels'
> & {
  readonly sortKey: number | null;
  readonly createdAt: Date | null;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
};

export type TaskComments = readonly TaskComment[];

/** Field names of the server's task routes. */
export interface TaskChanges {
  readonly name?: string;
  readonly description?: string | null;
  readonly priority?: TaskPriority;
  readonly start_date?: string | null;
  readonly end_date?: string | null;
  readonly list_id?: string;
  readonly assignee_ids?: readonly string[];
  /** The task's own mark, for boards without a list for done tasks. */
  readonly completed?: boolean;
}

export interface NewTask {
  /** Chosen by the app. A repeat with the same ID creates nothing. */
  readonly id: string;
  readonly listId: string;
  readonly name: string;
  readonly description: string | null;
  readonly priority: TaskPriority;
  readonly end_date: string | null;
}

/** Every call stops with `stopped` once `signal` is aborted. */
export interface TaskService {
  newId(): string;
  boards(workspaceId: string, signal: AbortSignal): Promise<TaskBoard[]>;
  lists(
    workspaceId: string,
    boardId: string,
    signal: AbortSignal
  ): Promise<TaskList[]>;
  /** All lists of a board, with the archived ones. */
  allLists(
    workspaceId: string,
    boardId: string,
    signal: AbortSignal
  ): Promise<TaskList[]>;
  /** One page of a board's tasks. `next` leads to the one after it. */
  boardTasks(
    workspaceId: string,
    boardId: string,
    cursor: string | null,
    signal: AbortSignal
  ): Promise<{ tasks: BoardTask[]; next: string | null }>;
  task(
    workspaceId: string,
    taskId: string,
    signal: AbortSignal
  ): Promise<TaskDetail>;
  /** `repeated`: an earlier request had created it, and this one did nothing. */
  create(
    workspaceId: string,
    task: NewTask,
    signal: AbortSignal,
    /** True when the request leaves, false when it certainly did nothing. */
    onSent?: (sent: boolean) => void
  ): Promise<{ id: string; repeated: boolean; deleted: boolean }>;
  update(
    workspaceId: string,
    taskId: string,
    changes: TaskChanges,
    signal: AbortSignal
  ): Promise<void>;
  /** The task above this one, and those below it. */
  family(
    workspaceId: string,
    taskId: string,
    signal: AbortSignal
  ): Promise<TaskFamily>;
  /** Oldest first. */
  comments(
    workspaceId: string,
    taskId: string,
    signal: AbortSignal
  ): Promise<TaskComments>;
  /** Only the person sends it again. */
  addComment(
    workspaceId: string,
    taskId: string,
    body: string,
    signal: AbortSignal
  ): Promise<void>;
  /** The server refuses a second link between the same two tasks. */
  linkSubtask(
    workspaceId: string,
    parentId: string,
    childId: string,
    signal: AbortSignal
  ): Promise<void>;
  /** Hides the task as completed for this person only, or shows it again. */
  setPersonallyCompleted(
    taskId: string,
    completed: boolean,
    signal: AbortSignal
  ): Promise<void>;
}

const CHALLENGE_HEADER = 'x-abuse-challenge';
const CHECK_TOKEN_HEADER = 'x-tuturuuu-turnstile-token';
const BOARDS_PER_PAGE = 200;
const BOARD_PAGES = 10;
const COMMENTS_PER_PAGE = 100;
const COMMENT_PAGES = 20;

/**
 * Creates and changes tasks through the routes `apps/mobile` uses. A write
 * counts as done only after a readable success answer.
 */
export class TaskApi implements TaskService {
  /** One security check at a time; a second one would replace the first. */
  private checks: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly options: AuthorizedOptions & {
      tasksBase: string;
      challenge: SecurityChallenge;
      newId: () => string;
    }
  ) {}

  newId(): string {
    return this.options.newId();
  }

  async boards(workspaceId: string, signal: AbortSignal) {
    const boards = new Map<string, TaskBoard>();
    for (let page = 1; page <= BOARD_PAGES; page++) {
      const body = await this.read(
        `${workspace(workspaceId)}/task-boards?page=${page}&pageSize=${BOARDS_PER_PAGE}&status=active`,
        signal
      );
      const rows = rowsOf(body, 'boards');
      for (const row of rows) {
        const id = requiredId(row.id);
        boards.set(id, {
          id,
          name: asNonEmptyTrimmedString(row.name) ?? '',
          viewOnly: row.guest_permission === 'view',
        });
      }
      const seen = (page - 1) * BOARDS_PER_PAGE + rows.length;
      const all = typeof body.count === 'number' ? body.count : seen;
      if (rows.length === 0 || seen >= all) return [...boards.values()];
    }
    // Some are missing, so these must not pass for all of them.
    throw new TaskError('unavailable');
  }

  async lists(workspaceId: string, boardId: string, signal: AbortSignal) {
    const lists = await this.allLists(workspaceId, boardId, signal);
    return lists.filter(({ archived }) => !archived);
  }

  async allLists(workspaceId: string, boardId: string, signal: AbortSignal) {
    const body = await this.read(
      `${workspace(workspaceId)}/task-boards/${encodeURIComponent(boardId)}/lists`,
      signal
    );
    return rowsOf(body, 'lists').map((row) => ({
      id: requiredId(row.id),
      name: asNonEmptyTrimmedString(row.name) ?? '',
      status: asNonEmptyTrimmedString(row.status),
      color: asNonEmptyTrimmedString(row.color),
      position: readNumber(row.position),
      archived: row.archived === true,
    }));
  }

  async boardTasks(
    workspaceId: string,
    boardId: string,
    cursor: string | null,
    signal: AbortSignal
  ) {
    const board = encodeURIComponent(boardId);
    const from = encodeURIComponent(cursor ?? 'start');
    const body = await this.read(
      `${workspace(workspaceId)}/tasks?boardId=${board}&cursor=${from}&includeRelationshipSummary=false`,
      signal
    );
    const { nextCursor } = body;
    // Without it nobody knows whether these are all.
    if (nextCursor !== null && typeof nextCursor !== 'string') {
      throw new TaskError('malformed');
    }
    return {
      tasks: rowsOf(body, 'tasks').map((row) => ({
        id: requiredId(row.id),
        title: typeof row.name === 'string' ? row.name : '',
        priority: readPriority(row.priority),
        endDate: readDate(row.end_date),
        listId: asNonEmptyTrimmedString(row.list_id),
        sortKey: readNumber(row.sort_key),
        createdAt: readDate(row.created_at),
        completedAt: readDate(row.completed_at),
        closedAt: readDate(row.closed_at),
        ...parsePeopleAndLabels(row),
      })),
      // The stages after the board's own tasks are tasks of other workspaces.
      next: nextCursor?.startsWith('board~') ? nextCursor : null,
    };
  }

  async task(workspaceId: string, taskId: string, signal: AbortSignal) {
    const body = await this.read(taskPath(workspaceId, taskId), signal);
    return parseDetail(body.task, taskId);
  }

  async create(
    workspaceId: string,
    task: NewTask,
    signal: AbortSignal,
    onSent?: (sent: boolean) => void
  ) {
    const { status, body } = await this.write(
      'POST',
      `${workspace(workspaceId)}/tasks`,
      task,
      signal,
      onSent
    );
    const created = isRecord(body.task) ? body.task : {};
    const id = asNonEmptyTrimmedString(created.id);
    if (!id) throw new TaskError('unconfirmed');
    return {
      id,
      repeated: status !== 201,
      deleted: Boolean(created.deleted_at),
    };
  }

  async update(
    workspaceId: string,
    taskId: string,
    changes: TaskChanges,
    signal: AbortSignal
  ) {
    const { body } = await this.write(
      'PUT',
      taskPath(workspaceId, taskId),
      changes,
      signal
    );
    if (!isRecord(body.task) || body.task.id !== taskId) {
      throw new TaskError('unconfirmed');
    }
  }

  async family(workspaceId: string, taskId: string, signal: AbortSignal) {
    const body = await this.read(
      `${taskPath(workspaceId, taskId)}/relationships`,
      signal
    );
    return {
      parentTask: isRecord(body.parentTask)
        ? linkedTask(body.parentTask)
        : null,
      childTasks: rowsOf(body, 'childTasks').map(linkedTask),
    };
  }

  async comments(workspaceId: string, taskId: string, signal: AbortSignal) {
    const path = `${taskPath(workspaceId, taskId)}/comments?limit=${COMMENTS_PER_PAGE}`;
    const comments: TaskComment[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < COMMENT_PAGES; page++) {
      const body: JsonRecord = await this.read(
        cursor ? `${path}&cursor=${encodeURIComponent(cursor)}` : path,
        signal
      );
      comments.push(...rowsOf(body, 'comments').map(parseComment));
      cursor = asNonEmptyTrimmedString(body.nextCursor);
      if (!cursor) return comments;
    }
    // The newest are missing, so these must not pass for all of them.
    throw new TaskError('unavailable');
  }

  async addComment(
    workspaceId: string,
    taskId: string,
    text: string,
    signal: AbortSignal
  ) {
    const { body } = await this.write(
      'POST',
      `${taskPath(workspaceId, taskId)}/comments`,
      { body: text },
      signal
    );
    if (!isRecord(body.comment)) throw new TaskError('unconfirmed');
  }

  async linkSubtask(
    workspaceId: string,
    parentId: string,
    childId: string,
    signal: AbortSignal
  ) {
    const { body } = await this.write(
      'POST',
      `${taskPath(workspaceId, parentId)}/relationships`,
      {
        source_task_id: parentId,
        target_task_id: childId,
        type: 'parent_child',
      },
      signal
    );
    if (!isRecord(body.relationship)) throw new TaskError('unconfirmed');
  }

  async setPersonallyCompleted(
    taskId: string,
    completed: boolean,
    signal: AbortSignal
  ) {
    await this.write(
      'PUT',
      `/api/v1/users/me/tasks/${encodeURIComponent(taskId)}/overrides`,
      { completed_at: completed ? new Date().toISOString() : null },
      signal
    );
  }

  private async read(path: string, signal: AbortSignal): Promise<JsonRecord> {
    const answer = await this.send('GET', path, undefined, signal);
    const failure = failureOf(answer);
    if (failure) throw new TaskError(failure);
    const body = parse(answer.body);
    if (!body) throw new TaskError('malformed');
    return body;
  }

  private async write(
    method: 'POST' | 'PUT',
    path: string,
    payload: object,
    signal: AbortSignal,
    onSent?: (sent: boolean) => void
  ): Promise<{ status: number; body: JsonRecord }> {
    const text = JSON.stringify(payload);
    const leaving = () => onSent?.(true);
    let answer = await this.send(method, path, text, signal, leaving);
    if (isChallenged(answer)) {
      onSent?.(false);
      // The server asks before it does anything, so the repeat is the first
      // time the change is made.
      const token = await this.check(signal);
      if (!token) {
        throw new TaskError(signal.aborted ? 'stopped' : 'securityCheck');
      }
      answer = await this.send(method, path, text, signal, leaving, {
        [CHECK_TOKEN_HEADER]: token,
      });
    }
    const failure = failureOf(answer);
    if (failure) {
      throw new TaskError(failure === 'unavailable' ? 'unconfirmed' : failure);
    }
    const body = parse(answer.body);
    if (!body) throw new TaskError('unconfirmed');
    return { status: answer.status, body };
  }

  private check(signal: AbortSignal): Promise<string | null> {
    const token = this.checks.then(() => {
      if (signal.aborted) throw new TaskError('stopped');
      return this.options.challenge.obtain(signal);
    });
    this.checks = token.catch(() => undefined);
    return token;
  }

  private async send(
    method: string,
    path: string,
    body: string | undefined,
    signal: AbortSignal,
    leaving?: () => void,
    headers?: Record<string, string>
  ): Promise<RawResponse> {
    const goOn = () => {
      if (signal.aborted) throw new TaskError('stopped');
    };
    goOn();
    let answer: RawResponse | null;
    try {
      answer = await authorized(
        this.options,
        joinUrl(this.options.tasksBase, path),
        { method, body, headers },
        () => {
          goOn();
          leaving?.();
        }
      );
    } catch (error) {
      goOn();
      if (!(error instanceof OfflineError)) throw error;
      throw new TaskError(
        method === 'GET' || error instanceof NotSentError
          ? 'offline'
          : 'unconfirmed'
      );
    }
    goOn();
    if (!answer) throw new TaskError('signInAgain');
    return answer;
  }
}

const workspace = (id: string) =>
  `/api/v1/workspaces/${encodeURIComponent(id)}`;
const taskPath = (workspaceId: string, taskId: string) =>
  `${workspace(workspaceId)}/tasks/${encodeURIComponent(taskId)}`;

const isChallenged = ({ status, headers }: RawResponse) =>
  status === 403 && headers.get(CHALLENGE_HEADER) !== null;

function failureOf(answer: RawResponse): TaskFailure | null {
  const { status, body } = answer;
  if (status >= 200 && status < 300) return null;
  if (isChallenged(answer)) return 'securityCheck';
  switch (status) {
    case 401:
      return 'signInAgain';
    case 403:
      return body.includes('MFA_REQUIRED') ? 'signInAgain' : 'forbidden';
    case 404:
      return 'gone';
    case 409:
      return body.includes('TASK_ID_UNAVAILABLE') ? 'idUnavailable' : 'full';
    case 429:
      return 'rateLimited';
    default:
      return status >= 400 && status < 500 ? 'refused' : 'unavailable';
  }
}

function parse(body: string): JsonRecord | null {
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function rowsOf(body: JsonRecord, key: string): JsonRecord[] {
  const rows = body[key];
  if (!Array.isArray(rows) || !rows.every(isRecord)) {
    throw new TaskError('malformed');
  }
  return rows;
}

function requiredId(value: unknown): string {
  const id = asNonEmptyTrimmedString(value);
  if (!id) throw new TaskError('malformed');
  return id;
}

const linkedTask = (row: JsonRecord): LinkedTask => ({
  id: requiredId(row.id),
  name: typeof row.name === 'string' ? row.name : '',
  completed: row.completed === true,
  board_id: asNonEmptyTrimmedString(row.board_id),
  board_name: asNonEmptyTrimmedString(row.board_name),
  display_number:
    typeof row.display_number === 'number' ? row.display_number : null,
  ticket_prefix: asNonEmptyTrimmedString(row.ticket_prefix),
});

function parseComment(row: JsonRecord): TaskComment {
  const author = isRecord(row.author) ? row.author : {};
  const authorId = asNonEmptyTrimmedString(author.id);
  return {
    id: requiredId(row.id),
    body: typeof row.body === 'string' ? row.body : '',
    author: authorId
      ? {
          id: authorId,
          displayName: asNonEmptyTrimmedString(author.display_name),
          avatarUrl: asNonEmptyTrimmedString(author.avatar_url),
        }
      : null,
    externalAuthor: asNonEmptyTrimmedString(row.external_author),
    createdAt: asNonEmptyTrimmedString(row.created_at),
    editedAt: asNonEmptyTrimmedString(row.edited_at),
  };
}

function parseDetail(row: unknown, taskId: string): TaskDetail {
  if (!isRecord(row) || row.id !== taskId) throw new TaskError('malformed');
  const listStatus = asNonEmptyTrimmedString(row.list_status);
  return {
    id: taskId,
    title: typeof row.name === 'string' ? row.name : '',
    description:
      typeof row.description === 'string' && row.description
        ? row.description
        : null,
    priority: readPriority(row.priority),
    startDate: readDate(row.start_date),
    endDate: readDate(row.end_date),
    listId: asNonEmptyTrimmedString(row.list_id),
    listName: asNonEmptyTrimmedString(row.list_name),
    listStatus,
    boardId: asNonEmptyTrimmedString(row.board_id),
    boardName: asNonEmptyTrimmedString(row.board_name),
    assigneeIds: asUniqueIdList(row.assignee_ids),
    ...parsePeopleAndLabels(row),
    completed:
      listStatus === 'review' ||
      listStatus === 'done' ||
      listStatus === 'closed',
    deleted: Boolean(row.deleted_at),
  };
}

const parsePeopleAndLabels = (row: JsonRecord) => ({
  assignees: namedRows(row.assignees).map((person) => ({
    id: person.id,
    name: asNonEmptyTrimmedString(person.row.display_name) ?? '',
    avatarUrl: asNonEmptyTrimmedString(person.row.avatar_url),
  })),
  labels: namedRows(row.labels).map((label) => ({
    id: label.id,
    name: asNonEmptyTrimmedString(label.row.name) ?? '',
    color: asNonEmptyTrimmedString(label.row.color),
  })),
});

/** The rows with an ID. A deleted person or label leaves an empty one. */
function namedRows(value: unknown): { id: string; row: JsonRecord }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const id = isRecord(row) && asNonEmptyTrimmedString(row.id);
    return id ? [{ id, row }] : [];
  });
}

const readNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function readDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new TaskError('malformed');
  return date;
}
