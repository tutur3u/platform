import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { accountTurns } from '../src/main/account-turns.ts';
import {
  type AccountPath,
  putAccountAt,
  readAccountAt,
  Refused,
  TooLarge,
  type Web,
} from '../src/main/account-web.ts';
import type { For } from '../src/main/home/home.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { homeSource } = await import('../src/main/home/account.ts');

const id = (end: number) =>
  `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const MINE = { id: id(1), name: 'Mine', personal: true };
const TEAM = { id: id(2), name: 'Team', personal: false };
const SITE = 'https://tuturuuu.com';
const LIST = `${SITE}/tasks/api/v1/users/me/tasks`;
const SHORT = 'completedLimit=0&view=glance&limit=7';
const FULL = `wsId=${MINE.id}&isPersonal=true&${SHORT}`;
const MARK = 'secret-7f3a';
const KB = 1_024;

const task = (number: number, workspace = MINE.id) => ({
  ...{ id: id(number), name: `Task ${number}`, end_date: null },
  ...{ description: MARK, assignees: [{ user: { display_name: MARK } }] },
  list: {
    ...{ id: id(400), name: MARK, status: 'active' },
    board: {
      ...{ id: id(500), name: 'Board', ws_id: workspace },
      workspaces: { id: workspace, name: `W${workspace.at(-1)}` },
    },
  },
});
const listOf = (upcoming: unknown[], more: object = {}) => ({
  ...{ overdue: [], today: [], upcoming },
  ...{ totalActiveTasks: upcoming.length, ...more },
});

type Answer = (url: string, init: RequestInit) => Response | Promise<Response>;
function anAccount(answer: Answer, before = async () => {}) {
  const asked: { method: string; url: string; body: unknown }[] = [];
  // What each of them said of where it comes from.
  const from: (string | null)[] = [];
  // Whether each of them may bring the next sign-in, and what cuts it off.
  const renews: (boolean | undefined)[] = [];
  const stops: (AbortSignal | null | undefined)[] = [];
  const now = { person: 'anna', isCurrent: true };
  const web = {
    fetch: async (url: string, init: RequestInit = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      asked.push({ method: init.method ?? 'GET', url, body });
      const headers = new Headers(init.headers);
      from.push(headers.get('origin'));
      stops.push(init.signal);
      // Tasks would then ask another person than the one who is signed in.
      assert.equal(headers.get('authorization'), null, url);
      assert.equal(init.redirect, 'error');
      return answer(url, init);
    },
  } as unknown as Web;
  const inTurn = accountTurns(
    {
      person: async () => {
        await before();
        return { person: now.person, session: 's' };
      },
      isOffline: () => false,
    },
    { most: 100, within: 1_000 }
  );
  const source = homeSource((_person, _isCurrent, mayRenew) => {
    renews.push(mayRenew);
    return web;
  }, inTurn);
  const stop = new AbortController();
  const ask = (library = MINE, mayRenew = true) => ({
    ...{ person: 'anna', library, stop: stop.signal, mayRenew },
    isCurrent: () => now.isCurrent && !stop.signal.aborted,
  });
  return { source, asked, from, renews, stops, now, ask, web, stop };
}

test('keeps the listed fields of a task and nothing else', async () => {
  const many = Array.from({ length: 9 }, (_, index) => task(10 + index));
  const { source, ask, asked } = anAccount(() => Response.json(listOf(many)));
  const found = await source.tasks!.list(ask());
  assert.equal(found.rows.length, 7);
  assert.equal(found.total, 9);
  assert.equal(found.isLarge, false);
  assert.deepEqual(found.rows[0], {
    ...{ id: id(10), name: 'Task 10', due: null, own: null },
    board: { id: id(500), name: 'Board' },
    workspace: { id: MINE.id, name: 'W1' },
  });
  // The others are kept for the search, with the same fields.
  assert.deepEqual(
    found.rest?.map(({ name }) => name),
    ['Task 17', 'Task 18']
  );
  assert.doesNotMatch(JSON.stringify(found), new RegExp(MARK));
  assert.deepEqual(
    asked.map(({ url }) => url),
    [`${LIST}?${FULL}`]
  );
});

test('reads the short list of the website as the full one', async () => {
  const short = {
    ...{ id: id(10), name: 'Task 10', end_date: '2026-12-26T00:00:00Z' },
    ...{ list_id: id(400), board_id: id(500), board_name: 'Board' },
    ...{ workspace_id: MINE.id, workspace_name: 'W1' },
    ...{ personal_board_id: id(600), personal_list_id: null },
  };
  const { source, ask } = anAccount(() =>
    Response.json({ tasks: [short], totalActiveTasks: 12 })
  );
  assert.deepEqual(await source.tasks!.list(ask()), {
    rows: [
      {
        ...{ id: id(10), name: 'Task 10', due: '2026-12-26T00:00:00.000Z' },
        board: { id: id(500), name: 'Board' },
        workspace: { id: MINE.id, name: 'W1' },
        own: { board: id(600), list: null },
      },
    ],
    ...{ rest: [], total: 12, isLarge: false },
  });
});

test("a team's workspace shows only its own tasks", async () => {
  const mixed = [task(10), task(11, TEAM.id), task(12)];
  const { source, ask } = anAccount(() => Response.json(listOf(mixed)));
  const team = await source.tasks!.list(ask(TEAM));
  assert.deepEqual(
    team.rows.map(({ name }) => name),
    ['Task 11']
  );
  assert.equal(team.total, 1);
  assert.equal((await source.tasks!.list(ask(MINE))).rows.length, 3);
});

test('a task that only the search would show costs nothing but itself', async () => {
  const many = Array.from({ length: 9 }, (_, index) => task(10 + index));
  const broken = { ...task(30), id: '../x' };
  const { source, ask } = anAccount(() =>
    Response.json(listOf([...many, broken, task(31)]))
  );
  const { rows, rest, total } = await source.tasks!.list(ask());
  assert.equal(rows.length, 7);
  assert.deepEqual(
    rest?.map(({ name }) => name),
    ['Task 17', 'Task 18', 'Task 31']
  );
  assert.equal(total, 11);
});

const done = (
  number: number,
  completed_at: string | null,
  place = MINE.id
) => ({
  ...{ ...task(number, place), completed_at },
});

test('of a finished task only its time comes, and what is missing is counted', async () => {
  const completed: object[] = [
    done(10, '2026-12-25T08:00:00+07:00'),
    done(11, null),
    done(12, '2026-12-20T00:00:00Z'),
  ];
  let total = 3;
  const { source, ask, asked, renews } = anAccount(() =>
    Response.json({ ...listOf([]), completed, totalCompletedTasks: total })
  );
  const rows = [
    { at: '2026-12-25T01:00:00.000Z' },
    { at: '2026-12-20T00:00:00.000Z' },
  ];
  assert.deepEqual(await source.finished(ask(MINE, false)), { rows, total: 2 });
  total = 40;
  assert.deepEqual(await source.finished(ask(MINE, false)), {
    rows,
    total: 39,
  });
  // Of a team's workspace only its own, and what is missing may be its own too.
  assert.deepEqual(await source.finished(ask(TEAM, false)), {
    rows: [],
    total: 37,
  });
  completed.push(done(13, '2026-12-24T00:00:00Z', TEAM.id));
  total = 4;
  assert.deepEqual(await source.finished(ask(TEAM, false)), {
    ...{ rows: [{ at: '2026-12-24T00:00:00.000Z' }], total: 1 },
  });
  // Finished only for this person. The task itself has no time, or its own one.
  const personal = { completed_at: '2026-12-23T00:00:00Z' };
  completed.splice(
    ...([0, 4] as const),
    { ...done(14, null), overrides: personal },
    { ...done(15, '2026-12-22T00:00:00Z'), overrides: personal }
  );
  total = 2;
  assert.deepEqual(await source.finished(ask(MINE, false)), {
    rows: [
      { at: '2026-12-23T00:00:00.000Z' },
      { at: '2026-12-22T00:00:00.000Z' },
    ],
    total: 2,
  });
  const mine = `${LIST}?wsId=${MINE.id}&isPersonal=true&completedLimit=500`;
  const team = `${LIST}?wsId=${TEAM.id}&isPersonal=false&completedLimit=500`;
  assert.deepEqual(
    asked.map(({ url }) => url),
    [mine, mine, team, team, mine]
  );
  assert.deepEqual(renews, [false, false, false, false, false]);
});

test('the long list of open tasks has an address of its own', async () => {
  const many = Array.from({ length: 9 }, (_, index) => task(10 + index));
  const { source, ask, asked, renews } = anAccount(() =>
    Response.json(listOf(many))
  );
  const found = await source.tasks!.all(ask(MINE, false));
  assert.equal(found.rows.length + (found.rest?.length ?? 0), 9);
  assert.doesNotMatch(JSON.stringify(found), new RegExp(MARK));
  // Of a team's workspace only its own.
  const team = await source.tasks!.all(ask(TEAM, false));
  assert.equal(team.rows.length, 0);
  assert.deepEqual(
    asked.map(({ url }) => url),
    [
      `${LIST}?wsId=${MINE.id}&isPersonal=true&completedLimit=0`,
      `${LIST}?wsId=${TEAM.id}&isPersonal=false&completedLimit=0`,
    ]
  );
  assert.deepEqual(renews, [false, false]);
});

test('without any task nothing is finished, and any other gap is no answer', async () => {
  let value: object = listOf([]);
  const { source, ask } = anAccount(() => Response.json(value));
  // Exactly what the website sends then, without a word about finished ones.
  for (const library of [MINE, TEAM])
    assert.deepEqual(await source.finished(ask(library)), {
      rows: [],
      total: 0,
    });
  const { today: _, ...short } = listOf([]);
  for (const other of [
    ...[listOf([task(10)]), listOf([], { totalActiveTasks: 1 }), short],
    ...[listOf([], { completed: [] }), listOf([], { totalCompletedTasks: 0 })],
    ...[listOf([], { today: null }), listOf([], { error: 'x' })],
  ]) {
    value = other;
    await assert.rejects(source.finished(ask()));
  }
});

test('an answer without its fields is no empty list', async () => {
  const wrong = [
    ...[{}, [], null, listOf([{}]), listOf([], { totalActiveTasks: null })],
    ...[listOf([], { today: null }), listOf([{ ...task(1), id: '../x' }])],
  ];
  for (const value of wrong) {
    const { source, ask } = anAccount(() => Response.json(value));
    await assert.rejects(source.tasks!.list(ask()));
    await assert.rejects(source.events(ask()));
  }
  const { source, ask } = anAccount(() => Response.json({}));
  await assert.rejects(source.chats(ask()));
});

/** An answer of exactly this many bytes. */
const sized = (value: object, bytes: number) => {
  const empty = JSON.stringify({ ...value, more: '' }).length;
  return Response.json({ ...value, more: 'x'.repeat(bytes - empty) });
};

test('only the full list of tasks may be long, up to 4 MB', async () => {
  const most = 4 * KB * KB;
  let bytes = most;
  const { source, ask, web } = anAccount(() =>
    sized({ ...listOf([task(10)]), data: [], lists: [] }, bytes)
  );
  assert.equal((await source.tasks!.list(ask())).isLarge, true);
  bytes = most + 1;
  const error = await source.tasks!.list(ask()).catch((fault: Error) => fault);
  assert.ok(error instanceof Error);
  assert.match(error.message, /too large/);
  assert.doesNotMatch(String(error.stack), new RegExp(MARK));
  bytes = 300 * KB;
  await assert.rejects(source.events(ask()), /too large/);
  for (const path of [
    '/api/v1/workspaces?limit=50',
    // The very same address, asked in the usual way.
    `/tasks/api/v1/users/me/tasks?${FULL}`,
  ] as AccountPath[])
    await assert.rejects(readAccountAt(web, path), /too large/);
});

test('asks Tasks for the listed addresses only', async () => {
  const { web, asked } = anAccount(() => Response.json({}));
  const at = '/tasks/api/v1' as const;
  for (const path of [
    `${at}/users/me/tasks`,
    `${at}/users/me/tasks?wsId=${id(1)}&isPersonal=true&completedLimit=1`,
    `${at}/users/me/tasks?wsId=${id(1)}&isPersonal=true&completedLimit=0&x=1`,
    `${at}/users/me/tasks?isPersonal=true&wsId=${id(1)}&completedLimit=0`,
    `${at}/users/me/tasks?completedLimit=0`,
    `${at}/workspaces/${id(1)}/tasks`,
    `${at}/workspaces/x/task-boards/${id(1)}/lists`,
    `${at}/workspaces/${id(1)}/task-boards/${id(1)}/lists?x=1`,
    `${at}/../../../api/auth/logout`,
    `${at}/%2e%2e/users`,
    `/api/../tasks/api/v1/users/me/tasks`,
    `//evil.example/api/v1/x` as '/api/',
    `/api\\..\\..\\x` as '/api/x',
  ] as AccountPath[])
    await assert.rejects(readAccountAt(web, path), /Not an address/, path);
  const lists = `${at}/workspaces/${id(1)}/task-boards/${id(1)}/lists` as const;
  await assert.rejects(readAccountAt(web, lists), /Not an address/);
  const mine = `${at}/users/me/tasks?${FULL}`;
  for (const path of [lists, mine] as unknown as `/api/${string}`[])
    await assert.rejects(putAccountAt(web, path, {}), /Not an address/);
  assert.deepEqual(asked, []);
});

test('a sign-in that is over is renewed once by the main website', async () => {
  let isOver = true;
  const { source, ask, asked } = anAccount((url) => {
    if (url.endsWith('/users/me/profile')) isOver = false;
    return isOver && url.startsWith(LIST)
      ? new Response('{}', { status: 401 })
      : Response.json(listOf([]));
  });
  assert.equal((await source.tasks!.list(ask())).total, 0);
  assert.equal(asked.length, 3);
  const still = anAccount(() => new Response('{}', { status: 401 }));
  await assert.rejects(still.source.tasks!.list(still.ask()));
  assert.equal(still.asked.length, 2, 'and not again and again');
  const no = anAccount(() => new Response('{}', { status: 403 }));
  await assert.rejects(no.source.tasks!.list(no.ask()));
  assert.equal(no.asked.length, 1);
});

test('what nobody has come for never renews the sign-in', async () => {
  const { source, ask, asked, renews } = anAccount(
    () => new Response('{}', { status: 401 })
  );
  for (const mayRenew of [false, true]) {
    await assert.rejects(source.events(ask(MINE, mayRenew)));
    await assert.rejects(source.chats(ask(MINE, mayRenew)));
    await assert.rejects(source.tasks!.list(ask(MINE, mayRenew)));
  }
  assert.deepEqual(renews, [false, false, false, true, true, true]);
  const profile = asked.map(({ url }) => url.endsWith('/users/me/profile'));
  assert.deepEqual(profile, [false, false, false, false, false, false, true]);
});

test('an answer that may bring the next sign-in is not cut off', async () => {
  for (const mayRenew of [false, true])
    for (const name of ['events', 'chats', 'tasks'] as const) {
      let go = () => {};
      const wait = new Promise<void>((resolve) => (go = resolve));
      const { source, ask, stop, stops } = anAccount(async (url) => {
        await wait;
        return Response.json(
          url.includes('chats') ? [] : { ...listOf([]), data: [] }
        );
      });
      const run: (one: For) => Promise<unknown> =
        name === 'tasks' ? source.tasks!.list : source[name];
      const done = run(ask(MINE, mayRenew)).then(
        () => 'answered',
        () => 'cut off'
      );
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(stops.length, 1);
      stop.abort();
      assert.equal(stops[0]?.aborted, !mayRenew, name);
      go();
      assert.equal(await done, mayRenew ? 'answered' : 'cut off', name);
    }
});

test('nothing for a person who has gone by then, or after an end', async () => {
  const { source, ask, now, asked, stop } = anAccount(() => {
    now.person = 'ben';
    return Response.json({ data: [] });
  });
  await assert.rejects(source.events(ask()));
  await assert.rejects(source.events(ask()));
  assert.equal(asked.length, 1);
  now.person = 'anna';
  stop.abort();
  await assert.rejects(source.events(ask()));
  assert.equal(asked.length, 1);
});

test('nothing is sent if it is over while it waits for its turn', async () => {
  let go = () => {};
  const wait = new Promise<void>((resolve) => (go = resolve));
  const { source, ask, now, asked } = anAccount(
    () => Response.json({ data: [] }),
    () => wait
  );
  const events = assert.rejects(source.events(ask()));
  now.isCurrent = false;
  go();
  await events;
  assert.deepEqual(asked, []);
});

test('a no and a long answer are told apart, and neither says what it was', async () => {
  const no = anAccount(() => new Response(MARK, { status: 403 }));
  await assert.rejects(
    no.source.events(no.ask()),
    (error) => error instanceof Refused && error.status === 403
  );
  const long = JSON.stringify([MARK.repeat(30_000)]);
  const many = anAccount(() => new Response(long));
  await assert.rejects(many.source.chats(many.ask()), (error) => {
    assert.ok(error instanceof TooLarge);
    assert.doesNotMatch(String(error.stack), new RegExp(MARK));
    return true;
  });
});

test('asks for five chats, and copes with a website that sends all', async () => {
  const all = Array.from({ length: 9 }, (_, index) => ({
    ...{ id: id(30 + index), title: `Chat ${index}`, model: MARK },
    created_at: '2026-12-25T00:00:00Z',
  }));
  const { source, ask, asked } = anAccount(() => Response.json(all));
  const { rows } = await source.chats(ask());
  // Each title whole, not cut by its place in the list.
  assert.deepEqual(
    rows.map(({ title }) => title),
    ['Chat 0', 'Chat 1', 'Chat 2', 'Chat 3', 'Chat 4']
  );
  assert.deepEqual(rows[0], {
    ...{ id: id(30), title: 'Chat 0', at: '2026-12-25T00:00:00.000Z' },
  });
  assert.deepEqual(asked, [
    {
      ...{ method: 'GET', body: null },
      url: 'https://tuturuuu.com/api/v1/ai/chats?limit=5',
    },
  ]);
});

test('the app ticks off nothing, names no website and sends no Authorization', async () => {
  const { source, ask, from } = anAccount((url) =>
    Response.json(url.includes('chats') ? [] : { ...listOf([]), data: [] })
  );
  assert.equal(source.tasks?.tick, null);
  await source.events(ask());
  await source.chats(ask());
  await source.tasks!.list(ask());
  assert.deepEqual(from, [null, null, null]);
});

test('asks for the events of one day and keeps their listed fields', async () => {
  const event = {
    ...{ id: id(20), title: `A\u202eb\n${'x'.repeat(300)}`, color: 'RED' },
    ...{ start_at: '2026-12-26T02:00:00Z', end_at: '2026-12-26T03:00:00Z' },
    ...{ description: MARK, location: MARK },
  };
  const { source, ask, asked } = anAccount(() =>
    Response.json({ data: [event, { ...event, color: MARK }] })
  );
  const { rows } = await source.events(ask());
  assert.deepEqual(
    rows.map(({ colour }) => colour),
    ['red', 'blue']
  );
  assert.match(rows[0]?.title ?? '', /^A b x+$/);
  assert.equal(rows[0]?.title.length, 200);
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(MARK));
  const url = new URL(asked[0]?.url ?? '');
  assert.equal(url.pathname, `/api/v1/workspaces/${MINE.id}/calendar/events`);
  const time = (name: string) => Date.parse(url.searchParams.get(name) ?? '');
  const hours = (time('end_at') - time('start_at')) / 3_600_000;
  assert.ok(hours >= 23 && hours <= 25);
  await source.week(ask());
  const week = new URL(asked[1]?.url ?? '').searchParams;
  assert.equal(week.get('start_at'), url.searchParams.get('start_at'));
  const days = Date.parse(week.get('end_at') ?? '') - time('start_at');
  assert.equal(Math.round(days / 86_400_000), 7);
});
