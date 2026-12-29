import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  PERSONAL_BOARD_ID,
  PERSONAL_LIST_ID,
  PERSONAL_WS_ID,
  resetTaskRouteFixtures,
  SOURCE_BOARD_ID,
  SOURCE_LIST_ID,
  SOURCE_WS_ID,
  USER_ID,
} from './task-route.test-fixture';

const ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SECOND_LIST_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SHARED_BOARD_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OTHER_USER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const TAKEN = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "tasks_pkey"',
};

type Row = Record<string, unknown> & { id: string; list_id: string };
type Result = { data: unknown; error: unknown };

/** The few tables that creating a task needs, with a real primary key. */
const db = {
  tasks: new Map<string, Row>(),
  lists: new Map<string, { board: string; deleted: boolean }>(),
  boards: new Map<string, string>(),
  members: new Set<string>(),
  shares: [] as { board: string; permission: 'view' | 'edit' }[],
  /** Errors for the next inserts and lookups. */
  insertErrors: [] as unknown[],
  lookupErrors: [] as unknown[],
  /** The insert works, and its answer is lost. */
  losesAnswer: false,
};

const boardOf = (id: string) => ({
  id,
  ws_id: db.boards.get(id),
  name: 'Board',
  ticket_prefix: 'T',
});

function withPlace(row: Row) {
  const list = db.lists.get(row.list_id);
  return {
    ...row,
    task_lists: {
      id: row.list_id,
      name: 'List',
      workspace_boards: boardOf(list?.board ?? ''),
    },
  };
}

function answer(
  table: string,
  eq: Map<string, unknown>,
  inserted: Row | null
): Result {
  if (table === 'tasks' && inserted) {
    const error = db.insertErrors.shift();
    if (error) return { data: null, error };
    const row = { ...inserted, id: inserted.id ?? crypto.randomUUID() };
    if (db.tasks.has(row.id)) return { data: null, error: TAKEN };
    db.tasks.set(row.id, { deleted_at: null, ...row });
    if (db.losesAnswer) return { data: null, error: { message: 'timeout' } };
    return { data: withPlace(row), error: null };
  }
  if (table === 'tasks' && eq.has('id')) {
    const error = db.lookupErrors.shift();
    if (error) return { data: null, error };
    const row = db.tasks.get(String(eq.get('id')));
    const isMine =
      !eq.has('creator_id') || row?.creator_id === eq.get('creator_id');
    return { data: row && isMine ? withPlace(row) : null, error: null };
  }
  if (table === 'task_lists') {
    const id = String(eq.get('id'));
    const list = db.lists.get(id);
    if (!list) return { data: null, error: null };
    const data = {
      ...{ id, board_id: list.board, status: 'active' },
      deleted: list.deleted,
      workspace_boards: boardOf(list.board),
    };
    return { data, error: null };
  }
  if (table === 'task_board_shares' && eq.has('shared_with_user_id')) {
    const boards = eq.get('boards') as string[] | undefined;
    const shares = db.shares.filter(
      ({ board }) => !boards || boards.includes(board)
    );
    const rows = shares.map(({ board, permission }) => ({
      ...{ id: `share-${board}`, board_id: board, permission },
      shared_with_user_id: USER_ID,
      workspace_boards: boardOf(board),
    }));
    return { data: rows, error: null };
  }
  return { data: null, error: null };
}

function query(table: string) {
  const eq = new Map<string, unknown>();
  let inserted: Row | null = null;
  let result: Promise<Result> | undefined;
  // Each query takes a turn, so that two requests run through each other.
  const run = () =>
    (result ??= Promise.resolve().then(() => answer(table, eq, inserted)));
  const chain: Record<string, unknown> = {
    eq: (name: string, value: unknown) => {
      eq.set(name, value);
      return chain;
    },
    in: (name: string, values: unknown) => {
      if (name === 'board_id') eq.set('boards', values);
      return chain;
    },
    insert: (row: Row) => {
      inserted = row;
      return chain;
    },
    maybeSingle: run,
    then: (...given: Parameters<Promise<Result>['then']>) =>
      run().then(...given),
  };
  for (const name of ['select', 'is', 'not', 'order', 'limit'])
    chain[name] = () => chain;
  return chain;
}

async function create(body: Record<string, unknown> = {}) {
  const { handleTaskRoutePOST } = await import('./route.js');
  const response = await handleTaskRoutePOST(
    new NextRequest('http://localhost/api/v1/workspaces/ws-1/tasks', {
      body: JSON.stringify({
        ...{ id: ID, name: 'Task', listId: PERSONAL_LIST_ID },
        ...body,
      }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) },
    {
      supabase: mocks.memberClient as never,
      user: { email: 'member@example.com', id: USER_ID } as never,
    }
  );
  return { status: response.status, body: await response.json() };
}

const store = (more: Partial<Row>) =>
  db.tasks.set(ID, {
    ...{ id: ID, name: 'Secret name', list_id: PERSONAL_LIST_ID },
    ...{ creator_id: USER_ID, deleted_at: null },
    ...more,
  });

beforeEach(() => {
  resetTaskRouteFixtures();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db.tasks.clear();
  db.lists = new Map([
    [PERSONAL_LIST_ID, { board: PERSONAL_BOARD_ID, deleted: false }],
    [SECOND_LIST_ID, { board: SHARED_BOARD_ID, deleted: false }],
    [SOURCE_LIST_ID, { board: SOURCE_BOARD_ID, deleted: false }],
  ]);
  db.boards = new Map([
    [PERSONAL_BOARD_ID, PERSONAL_WS_ID],
    [SHARED_BOARD_ID, PERSONAL_WS_ID],
    [SOURCE_BOARD_ID, SOURCE_WS_ID],
  ]);
  db.members = new Set([PERSONAL_WS_ID, SOURCE_WS_ID]);
  db.shares = [];
  db.insertErrors = [];
  db.lookupErrors = [];
  db.losesAnswer = false;
  mocks.adminClient.from.mockImplementation(query as never);
  mocks.verifyWorkspaceMembershipType.mockImplementation(
    async ({ wsId }: { wsId: string }) =>
      db.members.has(wsId)
        ? { ok: true }
        : { ok: false, error: 'membership_missing' }
  );
  mocks.getPermissions.mockResolvedValue({ containsPermission: () => true });
});

describe('creating a task with an ID of the caller', () => {
  it('uses the ID, and answers a repeat with the same task', async () => {
    const first = await create();
    expect(first.status).toBe(201);
    expect(first.body.task).toMatchObject({ id: ID, name: 'Task' });

    const again = await create({ name: 'Another name' });
    expect(again.status).toBe(200);
    expect(again.body.task).toMatchObject({ id: ID, name: 'Task' });
    expect(db.tasks.size).toBe(1);
  });

  it('creates one task for two requests at the same moment', async () => {
    const both = await Promise.all([create(), create()]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
    for (const { body } of both) expect(body.task.id).toBe(ID);
    expect(db.tasks.size).toBe(1);
  });

  it('finds the task when only the answer of the insert was lost', async () => {
    db.losesAnswer = true;
    expect(await create()).toMatchObject({
      status: 200,
      body: { task: { id: ID } },
    });
  });

  it('finds it when the faster one took the last place on the board', async () => {
    db.insertErrors = [{ message: 'TASK_CAPACITY_EXCEEDED' }];
    // Not there at the first look, and there after the refusal.
    const { get } = db.tasks;
    let looks = 0;
    store({});
    vi.spyOn(db.tasks, 'get').mockImplementation((id) =>
      looks++ === 0 ? undefined : get.call(db.tasks, id)
    );
    expect((await create()).status).toBe(200);
  });

  it.each([
    ['was moved to another list', { list_id: SECOND_LIST_ID }],
    ['is in the trash', { deleted_at: '2026-12-29T00:00:00Z' }],
  ])('still finds a task that %s', async (_case, more) => {
    store(more);
    const { status, body } = await create();
    expect(status).toBe(200);
    expect(body.task).toMatchObject({ id: ID, ...more });
  });

  it('finds it although its first list is archived now', async () => {
    store({ list_id: SECOND_LIST_ID });
    db.lists.set(PERSONAL_LIST_ID, { board: PERSONAL_BOARD_ID, deleted: true });
    expect((await create()).status).toBe(200);
  });

  it('answers the same for every task the caller may not know', async () => {
    const answers: unknown[] = [];
    const cases: (() => void)[] = [
      () => store({ creator_id: OTHER_USER_ID }),
      () => store({ list_id: SOURCE_LIST_ID }),
      () => {
        store({ list_id: SOURCE_LIST_ID });
        db.members.delete(SOURCE_WS_ID);
      },
      () =>
        store({
          list_id: SOURCE_LIST_ID,
          creator_id: OTHER_USER_ID,
          deleted_at: '2026-12-29T00:00:00Z',
        }),
    ];
    for (const prepare of cases) {
      prepare();
      answers.push(await create());
    }
    expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
    expect(answers[0]).toEqual({
      status: 409,
      body: { error: 'Task could not be created', code: 'TASK_ID_UNAVAILABLE' },
    });
    expect(db.tasks.get(ID)?.name).toBe('Secret name');
  });

  it('says nothing about an ID to someone who may not create here', async () => {
    db.members.clear();
    const free = await create();
    store({ creator_id: OTHER_USER_ID });
    expect(await create()).toEqual(free);
    expect(free.status).toBe(403);
  });

  it('checks a guest against the board where the task is now', async () => {
    db.members.clear();
    db.shares = [{ board: PERSONAL_BOARD_ID, permission: 'edit' }];
    expect((await create()).status).toBe(201);
    expect((await create()).status).toBe(200);

    store({ list_id: SECOND_LIST_ID });
    const moved = await create();
    expect(moved.status).toBe(409);
    expect(JSON.stringify(moved.body)).not.toContain('Secret name');

    db.shares = [{ board: SHARED_BOARD_ID, permission: 'view' }];
    expect((await create()).status).toBe(200);
    db.shares = [];
    expect((await create()).status).toBe(403);
  });

  it('calls a fault a fault, and creates nothing after it', async () => {
    db.lookupErrors = [{ message: 'connection lost' }];
    expect((await create()).status).toBe(500);
    expect(db.tasks.size).toBe(0);

    store({});
    mocks.verifyWorkspaceMembershipType
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, error: 'membership_lookup_failed' });
    expect((await create()).status).toBe(500);
  });

  it.each([
    ['label_ids', []],
    ['project_ids', []],
    ['assignee_ids', [USER_ID]],
    ['total_duration', 1],
    ['is_splittable', false],
    ['min_split_duration_minutes', 1],
    ['max_split_duration_minutes', 1],
    ['calendar_hours', null],
    ['auto_schedule', false],
  ])('refuses %s, whose failure would remove the task', async (name, value) => {
    expect((await create({ [name]: value })).status).toBe(400);
    expect(db.tasks.size).toBe(0);
  });

  it('refuses what is not an ID', async () => {
    expect((await create({ id: 'temporary-1' })).status).toBe(400);
  });

  it('changes nothing for a caller that sends none', async () => {
    const both = [
      await create({ id: undefined }),
      await create({ id: undefined }),
    ];
    expect(both.map(({ status }) => status)).toEqual([201, 201]);
    expect(db.tasks.size).toBe(2);

    db.insertErrors = [
      { message: 'TASK_CAPACITY_EXCEEDED', details: '{"limit":1}' },
      TAKEN,
    ];
    expect(await create({ id: undefined })).toEqual({
      status: 409,
      body: {
        code: 'TASK_CAPACITY_EXCEEDED',
        violations: [{ limit: 1 }],
        created: false,
      },
    });
    expect((await create({ id: undefined })).status).toBe(500);
  });
});
