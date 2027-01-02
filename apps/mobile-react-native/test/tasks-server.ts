// An in-memory server with the shape of the task routes the app uses.
// Synthetic fixtures only. No real people, IDs or tasks.
import type { Fetch } from '../src/data/request';
import {
  FakeBackend,
  type FakeResponse,
  headersOf,
  json,
  WORKSPACES_PATH,
  workspaceJson,
} from './fakes';

export const ME = 'user-1';

export type ServerTask = {
  id: string;
  ws: string;
  list_id: string;
  name: string;
  description: string | null;
  priority: string | null;
  start_date: string | null;
  end_date: string | null;
  assignee_ids: string[];
  deleted_at: string | null;
  /** The task's own mark, which My Tasks does not look at. */
  completed: boolean;
};

const lists = [
  { id: 'l-todo', board_id: 'b-1', name: 'To do', status: 'not_started' },
  { id: 'l-doing', board_id: 'b-1', name: 'Doing', status: 'active' },
  { id: 'l-review', board_id: 'b-1', name: 'Review', status: 'review' },
  { id: 'l-done', board_id: 'b-1', name: 'Finished', status: 'done' },
  {
    id: 'l-shut',
    board_id: 'b-1',
    name: 'Shut',
    status: 'closed',
    archived: true,
  },
  { id: 'l-single', board_id: 'b-2', name: 'Inbox', status: 'active' },
  {
    id: 'l-old',
    board_id: 'b-2',
    name: 'Old',
    status: 'active',
    archived: true,
  },
  { id: 'l-team', board_id: 'b-team', name: 'Sprint', status: 'active' },
  { id: 'l-shelf', board_id: 'b-team', name: 'Shelf', status: 'closed' },
];
const boards = [
  { id: 'b-1', ws_id: 'mine', name: 'Launch' },
  { id: 'b-2', ws_id: 'mine', name: 'Home' },
  { id: 'b-team', ws_id: 'team', name: 'Team board' },
];

type Request = { method: string; path: string; body: Record<string, unknown> };

/** What to do with a request instead of, or around, the normal answer. */
type Rule = (
  request: Request & { headers: Headers },
  next: () => FakeResponse
) => FakeResponse | Promise<FakeResponse>;

export class TasksServer extends FakeBackend {
  readonly tasks = new Map<string, ServerTask>();
  /** Tasks each person hid as completed. */
  readonly overrides = new Set<string>();
  readonly comments: { id: string; task: string; body: string; by: string }[] =
    [];
  /** The parent of each subtask. */
  readonly parents = new Map<string, string>();
  /** When the person finished tasks. */
  finished: string[] = [];
  rule: Rule | null = null;

  constructor() {
    super({
      [WORKSPACES_PATH]: () =>
        json([
          workspaceJson('mine', { name: 'Personal', personal: true }),
          workspaceJson('team'),
        ]),
    });
  }

  add(id: string, extra: Partial<ServerTask> = {}): ServerTask {
    const task: ServerTask = {
      id,
      ws: 'mine',
      list_id: 'l-todo',
      name: `Task ${id}`,
      description: null,
      priority: null,
      start_date: null,
      end_date: null,
      assignee_ids: [ME],
      deleted_at: null,
      completed: false,
      ...extra,
    };
    this.tasks.set(id, task);
    return task;
  }

  /** Every write the server was asked for, in order. */
  get writes(): Request[] {
    return this.requests
      .filter(({ init }) => init.method !== 'GET')
      .map(({ path, init }) => ({
        method: String(init.method),
        path,
        body: (init.body ? JSON.parse(String(init.body)) : {}) as Record<
          string,
          unknown
        >,
      }));
  }

  override readonly fetch: Fetch = async (url, init) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    this.requests.push({ path, url, init });
    const request = {
      method: String(init.method),
      path,
      body: init.body ? JSON.parse(String(init.body)) : {},
      headers: new Headers(init.headers),
    };
    const next = () => this.routes[path]?.() ?? this.handle(request);
    const answer = this.rule ? await this.rule(request, next) : next();
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  private handle({ method, path, body }: Request): FakeResponse {
    const { pathname, searchParams } = new URL(path, 'https://x.test');
    if (pathname === '/api/v1/users/me/tasks') {
      const since = searchParams.get('finishedSince');
      const finished = this.finished
        .filter((at) => since && Date.parse(at) >= Date.parse(since))
        .map((finished_at, index) => ({ id: `f-${index}`, finished_at }));
      return json({
        ...this.mine(searchParams.get('wsId') ?? ''),
        ...(since && { finished, totalFinishedTasks: finished.length }),
      });
    }
    const override = /\/me\/tasks\/([^/]+)\/overrides$/.exec(pathname)?.[1];
    if (override && method === 'PUT') {
      if (body.completed_at) this.overrides.add(override);
      else this.overrides.delete(override);
      return json({ success: true });
    }
    const [, ws, rest = ''] =
      /^\/api\/v1\/workspaces\/([^/]+)\/(.+)$/.exec(pathname) ?? [];
    if (rest === 'task-boards') {
      const mine = boards
        .filter(({ ws_id }) => ws_id === ws)
        .map((board) => ({ ...board, guest_permission: this.permission }));
      return json({ boards: mine, count: mine.length });
    }
    const board = /^task-boards\/([^/]+)\/lists$/.exec(rest)?.[1];
    if (board) {
      return json({ lists: lists.filter((list) => list.board_id === board) });
    }
    if (rest === 'tasks' && method === 'GET') {
      return this.page(String(ws), searchParams);
    }
    if (rest === 'tasks' && method === 'POST') {
      return this.create(String(ws), body);
    }
    const commented = /^tasks\/([^/]+)\/comments$/.exec(rest)?.[1];
    if (commented) {
      return this.commentsOf(commented, method, body, searchParams);
    }
    const comment = /^tasks\/[^/]+\/comments\/([^/]+)$/.exec(rest)?.[1];
    if (comment) return this.changeComment(comment, method, body);
    const family = /^tasks\/([^/]+)\/relationships$/.exec(rest)?.[1];
    if (family) return this.relationships(String(ws), family, method, body);
    const task = this.tasks.get(/^tasks\/([^/]+)$/.exec(rest)?.[1] ?? '');
    if (!task || task.ws !== ws) return json({ error: 'x' }, 404);
    if (method === 'PUT') Object.assign(task, body);
    return json({ task: this.detail(task) });
  }

  nameOf = (id: string) => `Person ${id}`;

  private commentsOf(
    task: string,
    method: string,
    body: Record<string, unknown>,
    query: URLSearchParams
  ): FakeResponse {
    const row = (comment: (typeof this.comments)[number]) => ({
      id: comment.id,
      body: comment.body,
      author: { id: comment.by, display_name: this.nameOf(comment.by) },
      created_at: '2026-12-01T00:00:00Z',
    });
    if (method === 'POST') {
      const id = `c-${this.comments.length + 1}`;
      const comment = { id, task, body: String(body.body), by: ME };
      this.comments.push(comment);
      return json({ comment: row(comment) }, 201);
    }
    const from = Number(query.get('cursor') ?? 0);
    const end = from + this.pageSize;
    const rows = this.comments.filter((comment) => comment.task === task);
    return json({
      comments: rows.slice(from, end).map(row),
      nextCursor: end < rows.length ? String(end) : null,
    });
  }

  private changeComment(
    id: string,
    method: string,
    body: Record<string, unknown>
  ): FakeResponse {
    const index = this.comments.findIndex((comment) => comment.id === id);
    const comment = this.comments[index];
    if (!comment) return json({ error: 'x' }, 404);
    if (comment.by !== ME) return json({ error: 'x' }, 403);
    if (method === 'DELETE') this.comments.splice(index, 1);
    else comment.body = String(body.body);
    return json({ success: true });
  }

  /** What a person may do who is only a guest. */
  permission: string | null = null;
  /** How many tasks of a board the server sends at once. */
  pageSize = 50;

  private page(ws: string, query: URLSearchParams): FakeResponse {
    const cursor = query.get('cursor') ?? '';
    const from = cursor === 'start' ? 0 : Number(cursor.split('~')[1]);
    const rows = [...this.tasks.values()]
      .filter((task) => task.ws === ws && !task.deleted_at)
      .map((task) => this.detail(task))
      .filter((task) => task.board_id === query.get('boardId'));
    const end = from + this.pageSize;
    return json({
      tasks: rows.slice(from, end),
      nextCursor:
        end < rows.length
          ? `board~${end}~null`
          : // Tasks of other workspaces come after a person's own.
            ws === 'mine'
            ? 'placed~start'
            : null,
    });
  }

  private relationships(
    ws: string,
    id: string,
    method: string,
    body: Record<string, unknown>
  ): FakeResponse {
    const task = this.tasks.get(id);
    if (!task || task.ws !== ws || task.deleted_at) {
      return json({ error: 'x' }, 404);
    }
    if (method === 'POST') {
      const child = String(body.target_task_id);
      if (!this.tasks.has(child)) return json({ error: 'x' }, 404);
      // The database takes one parent, and no link twice.
      if (this.parents.has(child)) return json({ error: 'x' }, 500);
      this.parents.set(child, String(body.source_task_id));
      return json({ relationship: { id: `r-${child}` } });
    }
    const linked = (other: ServerTask | undefined) => {
      if (!other || other.deleted_at) return [];
      const { name, completed, board_id, board_name } = this.detail(other);
      return [{ id: other.id, name, completed, board_id, board_name }];
    };
    return json({
      parentTask: linked(this.tasks.get(this.parents.get(id) ?? ''))[0] ?? null,
      childTasks: [...this.parents]
        .filter(([, parent]) => parent === id)
        .flatMap(([child]) => linked(this.tasks.get(child))),
    });
  }

  private create(ws: string, body: Record<string, unknown>): FakeResponse {
    const id = String(body.id);
    const known = this.tasks.get(id);
    if (known) return json({ task: known }, 200);
    if ('assignee_ids' in body) return json({ error: 'x' }, 400);
    const task = this.add(id, {
      ws,
      list_id: String(body.listId),
      name: String(body.name),
      description: body.description as string | null,
      priority: body.priority as string | null,
      end_date: body.end_date as string | null,
      assignee_ids: [],
    });
    return json({ task }, 201);
  }

  private detail({ ws: _ws, ...task }: ServerTask) {
    const list = lists.find(({ id }) => id === task.list_id);
    return {
      ...task,
      list_name: list?.name,
      list_status: list?.status,
      board_id: list?.board_id,
      board_name: boards.find(({ id }) => id === list?.board_id)?.name,
      completed:
        task.completed || list?.status === 'done' || list?.status === 'closed',
    };
  }

  private mine(ws: string) {
    const rows = [...this.tasks.values()]
      .filter(
        (task) =>
          !task.deleted_at &&
          (ws === 'mine'
            ? task.ws === ws || task.assignee_ids.includes(ME)
            : task.ws === ws && task.assignee_ids.includes(ME))
      )
      .map((task) => {
        const list = lists.find(({ id }) => id === task.list_id);
        const status = list?.status;
        const board = boards.find(({ id }) => id === list?.board_id);
        const overrides = this.overrides.has(task.id)
          ? { completed_at: '2026-06-10T00:00:00Z' }
          : null;
        return { ...task, overrides, list: { ...list, status, board } };
      })
      // The server leaves closed tasks out.
      .filter(({ list: { status } }) => status !== 'closed');
    const done = (row: (typeof rows)[number]) =>
      ['review', 'done'].includes(row.list.status ?? '') ||
      this.overrides.has(row.id);
    // The server looks ahead to the end of the seventh day.
    const reach = new Date();
    reach.setDate(reach.getDate() + 7);
    reach.setHours(23, 59, 59, 999);
    return {
      overdue: [],
      today: [],
      upcoming: rows.filter(
        (row) =>
          !done(row) && (!row.end_date || new Date(row.end_date) <= reach)
      ),
      completed: rows.filter(done),
      hasMoreCompleted: false,
    };
  }
}

/** The server does the work, but its answer never arrives. */
export const loseAnswer =
  (method: string): Rule =>
  (request, next) => {
    const answer = next();
    if (request.method === method) throw new TypeError('Network failed');
    return answer;
  };

export const refuse =
  (method: string, status: number, body: object = {}): Rule =>
  (request, next) =>
    request.method === method ? json(body, status) : next();

/** Asks for the security check before every write without a token. */
export const challengeWrites: Rule = (request, next) =>
  request.method === 'GET' || request.headers.get('x-tuturuuu-turnstile-token')
    ? next()
    : {
        ...json({ code: 'ABUSE_CHALLENGE_REQUIRED' }, 403),
        headers: { 'x-abuse-challenge': 'turnstile' },
      };

/** Holds requests of one method until `release` is called. */
export function hold(method: string) {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rule: Rule = async (request, next) => {
    if (request.method === method) await wait;
    return next();
  };
  return { rule, release };
}
