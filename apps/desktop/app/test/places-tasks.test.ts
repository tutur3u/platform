import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tasks } from '../src/main/places/apps/tasks.ts';
import type { Fields, Row } from '../src/shared/places/contract.ts';
import { aPlace, SCHOOL, type Site, TEAM } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const id = (end: number) =>
  `20000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const [BOARD, OTHER] = [id(1), id(2)];
const [OPEN, DONE, ELSEWHERE] = [id(11), id(12), id(13)];
const TASK = id(21);
const BASE = `/tasks/api/v1/workspaces/${TEAM}`;

type Task = Record<string, unknown> & { id: string };
const LISTS = [
  { id: DONE, name: 'Done', status: 'done', position: 2, board: BOARD },
  {
    ...{ id: OPEN, name: 'To do', status: 'not_started', color: 'BLUE' },
    ...{ position: 1, board: BOARD },
  },
  { id: ELSEWHERE, name: 'To do', status: 'active', position: 1, board: OTHER },
];

/** In the form of the website's own answers, as they were on 30 December. */
function website(first: Partial<Task> = {}, taskWsId = TEAM, hasView = false) {
  const all = new Map<string, Task>();
  all.set(TASK, {
    ...{ id: TASK, name: 'Buy phở', description: null, priority: null },
    ...{ start_date: null, end_date: '2027-01-02T10:00:00+00:00' },
    ...{ estimation_points: null, list_id: OPEN, deleted_at: null },
    ...{ completed_at: null, closed_at: null, created_at: 'then' },
    ...first,
  });
  const shown = (task: Task): Task => {
    const { board, status } = LISTS.find(({ id }) => id === task.list_id) ?? {};
    return { ...task, board_id: board, list_status: status };
  };
  const site: Site = {
    another(one) {
      const task = all.get(one);
      if (task) task.name = 'Somebody else wrote this';
    },
    answer({ method, path, body }) {
      const { pathname, searchParams } = new URL(path, 'https://x.example');
      if (pathname === `${BASE}/boards-with-lists`) {
        const boards = [BOARD, OTHER].map((board) => ({
          ...{ id: board, name: board === BOARD ? 'Team' : 'Other' },
          task_lists: LISTS.filter((list) => list.board === board),
        }));
        return { value: { boards } };
      }
      if (pathname === `${BASE}/tasks` && method === 'GET') {
        const isTrash = searchParams.get('includeDeleted') === 'only';
        const rows = [...all.values()]
          .filter(({ deleted_at }) => (deleted_at !== null) === isTrash)
          .filter(({ completed_at }) => {
            const wanted = searchParams.get('completed');
            return !wanted || (wanted === 'only') === (completed_at !== null);
          })
          .map(({ deleted_at: _hidden, ...task }) => shown(task as Task))
          .filter(
            ({ board_id }) =>
              !searchParams.has('boardId') ||
              board_id === searchParams.get('boardId')
          );
        const limit = searchParams.get('limit');
        if (limit) {
          const offset = Number(searchParams.get('offset'));
          const most = Math.min(Number(limit), hasView ? 1_000 : 200);
          const tasks = rows.slice(offset, offset + most);
          const count = tasks.length > 0 ? rows.length : 0;
          // One without the list view doesn't know the word, and says nothing.
          if (!hasView || searchParams.get('view') !== 'list')
            return { value: { tasks, count } };
          const short = tasks.map(({ description: _long, ...task }) => task);
          return { value: { tasks: short, view: 'list', limit: most, count } };
        }
        return { value: { tasks: rows, nextCursor: null } };
      }
      if (pathname === `${BASE}/tasks` && method === 'POST') {
        const { listId, ...fields } = body ?? {};
        const task = { ...fields, id: id(99), list_id: listId } as Task;
        all.set(task.id, { deleted_at: null, ...task });
        return { status: 201, value: { task } };
      }
      const task = all.get(pathname.split('/').at(-1) ?? '');
      if (!task || !pathname.startsWith(`${BASE}/tasks/`))
        return { status: 404, value: { error: 'Task not found' } };
      if (method === 'PUT') {
        const { deleted, ...fields } = body ?? {};
        Object.assign(task, fields);
        if (deleted !== undefined) task.deleted_at = deleted ? 'now' : null;
      }
      return { value: { task: shown(task), taskWsId } };
    },
  };
  return { site, all };
}

placeRules({
  ...{ app: tasks, site: () => website().site, kind: 'task', id: TASK },
  lists: [
    ['boards', {}],
    ['lists', { board: BOARD }],
    ['tasks', { board: BOARD, trash: 'none', next: null }],
    ['tasks', { board: BOARD, trash: 'only', next: null }],
    ['some', { board: BOARD, part: 'open', from: 0 }],
    ['some', { board: null, part: 'open', from: 0 }],
  ],
  add: { name: 'A new one', list: OPEN, end: '2027-01-03T10:00:00.000Z' },
  change: { name: 'Buy bún chả', priority: 'high' },
});

async function opened(first?: Partial<Task>, workspace?: string) {
  const { site, all } = website(first, workspace);
  const place = aPlace(tasks, site);
  const word = await place.word();
  const read = async () => {
    const answer = await place.online.read('tasks', word, 'task', TASK);
    assert.equal(answer.is, 'here');
    return (answer as { value: Row }).value;
  };
  const change = async (fields: Fields) => {
    const { seen } = await read();
    return place.online.save(
      ...(['tasks', word] as const),
      { do: 'change', kind: 'task', id: TASK, fields, seen },
      () => true
    );
  };
  return { ...place, all, word, read, change };
}

test('a tick moves the task to the list for it, and back', async () => {
  const { change, all, writes } = await opened();
  const done = await change({ done: true });
  assert.equal(done.is === 'saved' && done.row?.fields.done, true);
  assert.equal(all.get(TASK)?.list_id, DONE);
  const open = await change({ done: false });
  assert.equal(open.is === 'saved' && open.row?.fields.done, false);
  assert.deepEqual(
    writes().map(({ body }) => body),
    [{ list_id: DONE }, { list_id: OPEN }]
  );
});

test('a list comes with its board and colour, and a done task with its time', async () => {
  const completed_at = '2026-12-29T08:00:00+00:00';
  const { online, read, word } = await opened({ completed_at, list_id: DONE });
  const lists = await online.list('tasks', word, 'lists', { board: BOARD });
  assert.deepEqual(
    lists.is === 'here' && lists.value.rows.map(({ fields }) => fields),
    [
      { board: BOARD, name: 'To do', status: 'not_started', colour: 'BLUE' },
      { board: BOARD, name: 'Done', status: 'done', colour: '' },
    ]
  );
  const { fields, locked } = await read();
  assert.equal(fields.finished, '2026-12-29T08:00:00.000Z');
  assert.equal(locked.finished, 'not-yet');
});

test('a list gets many tasks at once, without their long texts', async () => {
  const { online, word, all, sent } = await opened({
    description: 'A long text',
  });
  const first = all.get(TASK) as Task;
  for (let n = 1; n < 250; n += 1)
    all.set(id(1_000 + n), { ...first, id: id(1_000 + n) });
  all.set(id(9_000), { ...first, id: id(9_000), completed_at: 'then' });
  const before = sent.length;
  const some = async (part: string, from: number) => {
    const answer = await online.list('tasks', word, 'some', {
      ...{ board: BOARD, part, from },
    });
    assert.ok(answer.is === 'here');
    return answer.value;
  };
  const start = await some('open', 0);
  assert.equal(start.rows.length, 200);
  assert.equal(start.next, '199');
  assert.ok(!('description' in (start.rows[0]?.fields ?? {})));
  const end = await some('open', 199);
  assert.equal(end.next, null);
  assert.equal(end.rows[0]?.id, start.rows.at(-1)?.id);
  assert.equal(start.rows.length + end.rows.length - 1, 250);
  assert.deepEqual(
    (await some('completed', 0)).rows.map((row) => row.id),
    [id(9_000)]
  );
  assert.equal(sent.length - before, 3);
});

test('a website with a view for lists gives a thousand at once', async () => {
  const { site, all } = website({}, TEAM, true);
  const first = all.get(TASK) as Task;
  const { online, sent, word: wordOf } = aPlace(tasks, site);
  const word = await wordOf();
  const some = (from: number) =>
    online.list('tasks', word, 'some', { board: null, part: 'open', from });
  const fill = (to: number) => {
    for (let n = all.size; n < to; n += 1)
      all.set(id(1_000 + n), { ...first, id: id(1_000 + n) });
  };
  fill(1_000);
  const before = sent.length;
  const exact = await some(0);
  assert.ok(exact.is === 'here');
  assert.equal(exact.value.rows.length, 1_000);
  // The number of all of them says it, and not that the answer is full.
  assert.equal(exact.value.next, null);
  const asked = new URL(sent.at(-1)?.path ?? '', 'https://x.example');
  assert.deepEqual(Object.fromEntries(asked.searchParams), {
    ...{ completed: 'exclude', closed: 'exclude', includeDeleted: 'none' },
    ...{ includeCount: 'true', includeRelationshipSummary: 'false' },
    ...{ limit: '1000', offset: '0', sortBy: 'created-date-asc' },
    ...{ sourceScope: 'current_board', view: 'list' },
  });
  fill(1_250);
  const start = await some(0);
  assert.equal(start.is === 'here' && start.value.next, '999');
  const end = await some(999);
  assert.ok(end.is === 'here');
  assert.deepEqual([end.value.rows.length, end.value.next], [251, null]);
  assert.equal(sent.length - before, 3);
});

test('a list view that does not say how many there are is no answer', async () => {
  const { site } = website({}, TEAM, true);
  const answer = site.answer.bind(site);
  site.answer = (asked) => {
    const given = answer(asked);
    const value = { ...(given.value as object) } as Record<string, unknown>;
    if (value.view === 'list') delete value.count;
    return { ...given, value };
  };
  const { online, word: wordOf } = aPlace(tasks, site);
  const given = { board: null, part: 'open', from: 0 };
  const some = await online.list('tasks', await wordOf(), 'some', given);
  assert.equal(some.is, 'closed');
});

test('one question brings the tasks of all boards, and a guest gets them another way', async () => {
  const { site, all } = website();
  const first = all.get(TASK) as Task;
  all.set(id(30), { ...first, id: id(30), list_id: ELSEWHERE });
  let isGuest = false;
  const answer = site.answer.bind(site);
  site.answer = (asked) => {
    const { pathname, searchParams } = new URL(asked.path, 'https://x.example');
    const isRefused =
      pathname.endsWith('/tasks') && searchParams.has('sourceScope');
    return isGuest && isRefused ? { status: 403, value: {} } : answer(asked);
  };
  const { online, sent, word: wordOf } = aPlace(tasks, site);
  const word = await wordOf();
  const some = async (board: string | null) => {
    const given = { board, part: 'open', from: 0 };
    const answer = await online.list('tasks', word, 'some', given);
    assert.ok(answer.is === 'here');
    return answer.value;
  };
  const { rows, next } = await some(null);
  assert.equal(next, null);
  assert.deepEqual(
    rows.map(({ id, fields }) => [id, fields.board]),
    [
      [TASK, BOARD],
      [id(30), OTHER],
    ]
  );
  assert.match(sent.at(-1)?.path ?? '', /sourceScope=current_board/);
  isGuest = true;
  for (const board of [null, OTHER])
    assert.deepEqual(await some(board), { rows: [], next: 'one-by-one' });
  const given = { board: OTHER, trash: 'none', next: null };
  const alone = await online.list('tasks', word, 'tasks', given);
  assert.deepEqual(
    alone.is === 'here' && alone.value.rows.map((row) => row.id),
    [id(30)]
  );
});

test('after a "too many" the app goes slowly, and a second one stops it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const { site } = website();
  let refusals = 1;
  const answer = site.answer.bind(site);
  site.answer = (asked) => {
    if (refusals <= 0) return answer(asked);
    refusals -= 1;
    return { status: 429, value: {} };
  };
  const { online, sent, word: wordOf } = aPlace(tasks, site);
  const word = await wordOf();
  const some = () =>
    online.list('tasks', word, 'some', { board: BOARD, part: 'open', from: 0 });
  const settle = async () => {
    for (let n = 0; n < 10; n += 1)
      await new Promise((go) => void setImmediate(go));
  };
  const later = async (ms: number) => {
    await settle();
    t.mock.timers.tick(ms);
    await settle();
  };
  const first = some();
  await later(999);
  assert.equal(sent.length, 1);
  await later(1);
  assert.equal((await first).is, 'here');
  assert.equal(sent.length, 2);
  // For a while they go one by one.
  const both = [some(), some()];
  await later(1_000);
  assert.equal(sent.length, 3);
  await later(1_000);
  await Promise.all(both);
  assert.equal(sent.length, 4);
  refusals = 2;
  await later(60_000);
  const last = some();
  await later(1_000);
  assert.deepEqual(await last, { is: 'closed', why: 'stopped' });
});

test('after the second "too many", nothing that waits is sent any more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const site: Site = {
    another() {},
    answer: () => ({ status: 429, value: {} }),
  };
  const { online, sent, word: wordOf } = aPlace(tasks, site);
  const word = await wordOf();
  const later = async (ms: number) => {
    for (const wait of [0, ms]) {
      t.mock.timers.tick(wait);
      for (let n = 0; n < 10; n += 1)
        await new Promise((go) => void setImmediate(go));
    }
  };
  const all = [0, 1, 2, 3].map((from) =>
    online.list('tasks', word, 'some', { board: BOARD, part: 'open', from })
  );
  await later(1_000);
  // All of them once, and the first one again.
  assert.equal(sent.length, 5);
  for (let second = 0; second < 5; second += 1) await later(1_000);
  assert.equal(sent.length, 5);
  for (const answer of await Promise.all(all))
    assert.deepEqual(answer, { is: 'closed', why: 'stopped' });
});

test('two lists that need the boards at once ask for them once', async () => {
  const { online, word, sent } = await opened();
  const boards = () =>
    sent.filter(({ path }) => path.endsWith('/boards-with-lists')).length;
  const both = () =>
    Promise.all([
      online.list('tasks', word, 'boards', {}),
      online.list('tasks', word, 'lists', { board: null }),
    ]);
  for (const { is } of await both()) assert.equal(is, 'here');
  assert.equal(boards(), 1);
  // Later it is asked anew.
  await both();
  assert.equal(boards(), 2);
});

test('only what was changed is sent', async () => {
  const { change, writes } = await opened();
  await change({ description: 'Two bowls', end: null });
  assert.deepEqual(writes()[0]?.body, {
    ...{ description: 'Two bowls', end_date: null },
  });
});

test('a formatted text is shown and can not be changed', async () => {
  const description = JSON.stringify({
    type: 'doc',
    content: [
      { type: 'heading', content: [{ type: 'text', text: 'Shopping' }] },
    ],
  });
  const { change, read, writes } = await opened({ description });
  assert.equal((await read()).locked.description, 'formatted');
  const saved = await change({ description: 'Gone' });
  assert.deepEqual(saved, {
    ...{ is: 'not-saved', why: 'not-valid', field: 'description' },
  });
  assert.equal((await change({ name: 'Still mine' })).is, 'saved');
  assert.deepEqual(writes()[0]?.body, { name: 'Still mine' });
});

test('a task can not leave its board, and no wrong value is sent', async () => {
  const { change, writes } = await opened();
  for (const [field, value] of [
    ['list', ELSEWHERE],
    ['list', 'x'],
    ['board', OTHER],
    ['name', ' '],
    ['priority', 'urgent'],
    ['end', 'tomorrow'],
    ['estimate', 9],
    ['deleted', true],
  ] as const) {
    const saved = await change({ [field]: value });
    assert.deepEqual(saved, { is: 'not-saved', why: 'not-valid', field });
  }
  assert.equal(writes().length, 0);
});

test('a task of another workspace is no answer', async () => {
  const { online, word } = await opened({}, SCHOOL);
  const answer = await online.read('tasks', word, 'task', TASK);
  assert.deepEqual(answer, { is: 'closed', why: 'offline' });
});

test('out of the trash it is as it was', async () => {
  const { online, word, all } = await opened({ deleted_at: 'then' });
  const back = await online.save(
    ...(['tasks', word] as const),
    { do: 'bringBack', kind: 'task', id: TASK },
    () => true
  );
  assert.equal(back.is === 'saved' && back.row?.inTrash, false);
  assert.equal(all.get(TASK)?.deleted_at, null);
});
