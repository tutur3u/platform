import { isTaskBoardOpenStatus } from '../../../../packages/utils/src/task-finished-lists';
import {
  asNonEmptyTrimmedString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import {
  isSystemWorkspace,
  parseWorkspace,
  type Workspace,
} from '../logic/workspace';
import type { TaskPriority } from '../features/tasks/types';
import { authorized, type AuthorizedOptions, joinUrl } from './authorized';
import { OfflineError } from './request';

export type ApiFailure =
  /** 401, or the account needs its second step again. */
  | 'signInAgain'
  /** 403: the person may not read this workspace. */
  | 'forbidden'
  | 'rateLimited'
  | 'unavailable'
  | 'offline'
  /** A 2xx body that does not match the contract. */
  | 'malformed';

export class ApiError extends Error {
  constructor(readonly failure: ApiFailure) {
    super(`ApiError(${failure})`);
    this.name = 'ApiError';
  }
}

export interface MyTask {
  readonly id: string;
  readonly title: string;
  readonly priority: TaskPriority;
  readonly endDate: Date | null;
  readonly completed: boolean;
  /** Open, but somebody else's turn, so it is never late. */
  readonly inReview: boolean;
  /** Done for this person alone. Everybody else sees it as open. */
  readonly doneForMe: boolean;
  readonly boardId: string | null;
  readonly boardName: string | null;
  readonly listId: string | null;
  readonly listName: string | null;
  /** The board's own workspace, which can differ from the one on screen. */
  readonly workspaceId: string | null;
}

export interface MyTasksPage {
  readonly tasks: readonly MyTask[];
  readonly hasMoreCompleted: boolean;
}

export interface AccountReads {
  workspaces(): Promise<Workspace[]>;
  myTasks(workspace: Workspace, completedPage: number): Promise<MyTasksPage>;
}

const COMPLETED_PER_PAGE = 20;

/**
 * Reads the signed-in person's workspaces and tasks. It sends a Bearer token,
 * never cookies, and has no way to change anything on the server.
 */
export class AccountApi implements AccountReads {
  constructor(
    private readonly options: AuthorizedOptions & {
      apiBase: string;
      tasksBase: string;
    }
  ) {}

  /** Workspaces the person is a member of. Board guests have no membership. */
  async workspaces(): Promise<Workspace[]> {
    const body = await this.get(this.options.apiBase, '/api/v1/workspaces');
    if (!Array.isArray(body)) throw new ApiError('malformed');
    return parsed(() =>
      body
        .filter((row) => !isRecord(row) || row.access_type !== 'guest')
        .map(parseWorkspace)
        .filter((workspace) => !workspace.deleted)
    );
  }

  /**
   * A personal workspace gathers the person's tasks from every workspace they
   * can read; any other one returns its own tasks only.
   */
  async myTasks(
    workspace: Workspace,
    completedPage: number
  ): Promise<MyTasksPage> {
    const query = new URLSearchParams({
      wsId: workspace.id,
      isPersonal: String(workspace.personal && !isSystemWorkspace(workspace)),
      completedPage: String(completedPage),
      completedLimit: String(COMPLETED_PER_PAGE),
    });
    const body = await this.get(
      this.options.tasksBase,
      `/api/v1/users/me/tasks?${query.toString()}`
    );
    return parsed(() => parseMyTasks(body));
  }

  private async get(base: string, path: string): Promise<unknown> {
    const response = await authorized(this.options, joinUrl(base, path), {
      method: 'GET',
    }).catch((error: unknown) => {
      throw error instanceof OfflineError ? new ApiError('offline') : error;
    });
    if (!response) throw new ApiError('signInAgain');
    const failure = failureOf(response.status, response.body);
    if (failure) throw new ApiError(failure);
    return parsed(() => JSON.parse(response.body) as unknown);
  }
}

export function failureOf(status: number, body: string): ApiFailure | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return 'signInAgain';
  if (status === 403) {
    return body.includes('MFA_REQUIRED') ? 'signInAgain' : 'forbidden';
  }
  return status === 429 ? 'rateLimited' : 'unavailable';
}

function parsed<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new ApiError('malformed');
  }
}

function parseMyTasks(body: unknown): MyTasksPage {
  if (!isRecord(body)) throw new ApiError('malformed');
  const group = (name: string, required: boolean) => {
    const rows = body[name];
    // The server leaves `completed` out when the person has no tasks at all.
    if (rows === undefined && !required) return [];
    if (!Array.isArray(rows)) throw new ApiError('malformed');
    return rows.map((row) => parseTask(row, name === 'completed'));
  };
  return {
    tasks: [
      ...group('overdue', true),
      ...group('today', true),
      ...group('upcoming', true),
      ...group('completed', false),
    ],
    hasMoreCompleted: body.hasMoreCompleted === true,
  };
}

function parseTask(row: unknown, completed: boolean): MyTask {
  if (!isRecord(row)) throw new ApiError('malformed');
  const id = asNonEmptyTrimmedString(row.id);
  if (!id) throw new ApiError('malformed');
  const list = nested(row, 'list');
  const board = nested(list, 'board');
  const own = nested(row, 'overrides');
  const inReview = list.status === 'review';
  const isHidden = Boolean(own.completed_at ?? own.personally_unassigned);
  return {
    id,
    title: asNonEmptyTrimmedString(row.name) ?? '',
    priority: readPriority(row.priority),
    endDate: readDate(row.end_date),
    // The server puts tasks in review beside the done ones. They are open.
    completed: completed && (!inReview || isHidden),
    inReview,
    doneForMe:
      completed &&
      Boolean(own.completed_at) &&
      isTaskBoardOpenStatus(asNonEmptyTrimmedString(list.status)),
    boardId: asNonEmptyTrimmedString(board.id),
    boardName: asNonEmptyTrimmedString(board.name),
    listId: asNonEmptyTrimmedString(list.id),
    listName: asNonEmptyTrimmedString(list.name),
    workspaceId: asNonEmptyTrimmedString(board.ws_id),
  };
}

const priorities: readonly unknown[] = ['critical', 'high', 'normal', 'low'];

export function readPriority(value: unknown): TaskPriority {
  return priorities.includes(value) ? (value as TaskPriority) : null;
}

function nested(row: JsonRecord, key: string): JsonRecord {
  const value = row[key];
  return isRecord(value) ? value : {};
}

function readDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new ApiError('malformed');
  return date;
}
