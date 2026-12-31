// The task routes, their security check and their failures. Synthetic only.
import { OfflineError } from '../src/data/request';
import type { TaskFailure } from '../src/data/task-api';
import { FakeChallenge, json, tasksFor } from './fakes';
import {
  challengeWrites,
  loseAnswer,
  refuse,
  TasksServer,
} from './tasks-server';

const live = () => new AbortController().signal;
const newTask = {
  id: 'new-1',
  listId: 'l-doing',
  name: 'Write',
  description: null,
  priority: 'high',
  end_date: null,
} as const;

test('a write carries the token, no cookies and only its own fields', async () => {
  const server = new TasksServer();
  await tasksFor(server).create('mine', newTask, live());
  const [request] = server.requests;
  expect(request?.url).toBe(
    'https://tasks.example.test/api/v1/workspaces/mine/tasks'
  );
  expect(request?.init).toMatchObject({
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
  });
  const headers = new Headers(request?.init.headers);
  expect(headers.get('Authorization')).toBe('Bearer token-1');
  expect(headers.get('Content-Type')).toBe('application/json');
  expect(server.writes[0]?.body).toEqual(newTask);
});

test('archived lists are left out and boards are asked for as active', async () => {
  const server = new TasksServer();
  const api = tasksFor(server);
  expect((await api.boards('mine', live())).map(({ id }) => id)).toEqual([
    'b-1',
    'b-2',
  ]);
  expect(server.requests[0]?.path).toContain('status=active');
  expect((await api.lists('mine', 'b-2', live())).map(({ id }) => id)).toEqual([
    'l-single',
  ]);
});

test('boards beyond the first page are read as well', async () => {
  const server = new TasksServer();
  const page = (number: number, from: number, to: number) => {
    server.routes[
      `/api/v1/workspaces/mine/task-boards?page=${number}&pageSize=200&status=active`
    ] = () =>
      json({
        boards: Array.from({ length: to - from }, (_, index) => ({
          id: `b-${from + index}`,
          name: 'Board',
        })),
        count: 201,
      });
  };
  page(1, 0, 200);
  page(2, 200, 201);
  const boards = await tasksFor(server).boards('mine', live());
  expect(boards).toHaveLength(201);
  expect(server.requests).toHaveLength(2);
});

describe('the security check', () => {
  test('runs once and only the repeat makes the change', async () => {
    const server = new TasksServer();
    server.rule = challengeWrites;
    const challenge = new FakeChallenge();
    await tasksFor(server, undefined, challenge).create(
      'mine',
      newTask,
      live()
    );
    expect(challenge.issued).toBe(1);
    expect(server.writes).toHaveLength(2);
    expect(server.writes[1]).toEqual(server.writes[0]);
    expect(
      server.requests.map(({ init }) =>
        new Headers(init.headers).get('x-tuturuuu-turnstile-token')
      )
    ).toEqual([null, 'synthetic-check-1']);
    expect(server.tasks.size).toBe(1);
  });

  test('is not repeated when the server refuses its token', async () => {
    const server = new TasksServer();
    server.rule = () => ({
      ...json({}, 403),
      headers: { 'x-abuse-challenge': 'turnstile' },
    });
    const challenge = new FakeChallenge();
    await expect(
      tasksFor(server, undefined, challenge).create('mine', newTask, live())
    ).rejects.toMatchObject({ failure: 'securityCheck' });
    expect(challenge.issued).toBe(1);
    expect(server.requests).toHaveLength(2);
  });

  test('sends nothing more when it was not completed', async () => {
    const server = new TasksServer();
    server.rule = challengeWrites;
    const challenge = new FakeChallenge();
    challenge.failNext = true;
    await expect(
      tasksFor(server, undefined, challenge).create('mine', newTask, live())
    ).rejects.toMatchObject({ failure: 'securityCheck' });
    expect(server.requests).toHaveLength(1);
  });

  test('two changes each get their own token', async () => {
    const server = new TasksServer();
    server.add('t-1');
    server.add('t-2');
    server.rule = challengeWrites;
    const api = tasksFor(server);
    await Promise.all(
      ['t-1', 't-2'].map((id) =>
        api.update('mine', id, { name: 'New' }, live())
      )
    );
    expect([...server.tasks.values()].map(({ name }) => name)).toEqual([
      'New',
      'New',
    ]);
  });
});

test('says when a new task is on its way and when it certainly is not', async () => {
  const server = new TasksServer();
  server.rule = challengeWrites;
  const sent: boolean[] = [];
  const note = (value: boolean) => sent.push(value);
  await tasksFor(server).create('mine', newTask, live(), note);
  expect(sent).toEqual([true, false, true]);
  sent.length = 0;
  const signedOut = tasksFor(server, async () => null);
  await expect(
    signedOut.create('mine', newTask, live(), note)
  ).rejects.toMatchObject({ failure: 'signInAgain' });
  expect(sent).toEqual([]);
});

describe('after the account or workspace changed', () => {
  test('a token that arrives late sends nothing', async () => {
    const server = new TasksServer();
    const abort = new AbortController();
    const api = tasksFor(server, async () => {
      abort.abort();
      return 'other-account';
    });
    await expect(
      api.create('mine', newTask, abort.signal)
    ).rejects.toMatchObject({ failure: 'stopped' });
    expect(server.requests).toEqual([]);
  });

  test('a running security check ends and sends nothing', async () => {
    const server = new TasksServer();
    server.rule = challengeWrites;
    const challenge = new FakeChallenge();
    challenge.hold = true;
    const abort = new AbortController();
    const saving = tasksFor(server, undefined, challenge).create(
      'mine',
      newTask,
      abort.signal
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    abort.abort();
    await expect(saving).rejects.toMatchObject({ failure: 'stopped' });
    expect(server.requests).toHaveLength(1);
    expect(server.tasks.size).toBe(0);
  });
});

test.each<[number, object, TaskFailure]>([
  [401, {}, 'signInAgain'],
  [403, { code: 'MFA_REQUIRED' }, 'signInAgain'],
  [403, {}, 'forbidden'],
  [404, {}, 'gone'],
  [409, {}, 'full'],
  [409, { code: 'TASK_ID_UNAVAILABLE' }, 'idUnavailable'],
  [400, {}, 'refused'],
  [429, {}, 'rateLimited'],
  // It may have failed after the change was made.
  [500, {}, 'unconfirmed'],
  // A success that names no task confirms nothing.
  [200, {}, 'unconfirmed'],
])('%i %j is reported as %s', async (status, body, failure) => {
  const server = new TasksServer();
  server.rule = refuse('POST', status, body);
  await expect(
    tasksFor(server).create('mine', newTask, live())
  ).rejects.toMatchObject({ failure });
});

test('offline and an unknown outcome are told apart', async () => {
  const server = new TasksServer();
  server.add('t-1');
  const offline = tasksFor(server, async () => {
    throw new OfflineError();
  });
  await expect(offline.create('mine', newTask, live())).rejects.toMatchObject({
    failure: 'offline',
  });
  server.rule = loseAnswer('POST');
  await expect(
    tasksFor(server).create('mine', newTask, live())
  ).rejects.toMatchObject({ failure: 'unconfirmed' });
  server.rule = loseAnswer('GET');
  await expect(
    tasksFor(server).task('mine', 't-1', live())
  ).rejects.toMatchObject({ failure: 'offline' });
});

test('a session that ended sends nothing', async () => {
  const server = new TasksServer();
  await expect(
    tasksFor(server, async () => null).create('mine', newTask, live())
  ).rejects.toMatchObject({ failure: 'signInAgain' });
  expect(server.requests).toEqual([]);
});
