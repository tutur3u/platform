// Synthetic fixtures only. No real people, workspaces or tasks.
import type { ApiFailure } from '../src/data/account-api';
import { OfflineError } from '../src/data/request';
import {
  apiFor,
  FakeBackend,
  json,
  taskJson,
  tasksJson,
  tasksPath,
  twoWorkspaces,
  WORKSPACES_PATH,
  workspaceJson,
} from './fakes';

const answering = (body: unknown, status = 200) =>
  new FakeBackend({ [WORKSPACES_PATH]: () => json(body, status) });

async function personal(backend: FakeBackend) {
  const found = (await apiFor(twoWorkspaces()).workspaces()).find(
    ({ personal }) => personal
  );
  if (!found) throw new Error('fixture without a personal workspace');
  return { api: apiFor(backend), workspace: found };
}

test('requests carry the token and no cookies, and only read', async () => {
  const backend = twoWorkspaces();
  const api = apiFor(backend);
  for (const workspace of await api.workspaces()) {
    await api.myTasks(workspace, 0);
  }
  expect(backend.requests.map(({ url }) => url)).toEqual([
    `https://platform.example.test${WORKSPACES_PATH}`,
    `https://tasks.example.test${tasksPath('team', false)}`,
    `https://tasks.example.test${tasksPath('mine', true)}`,
  ]);
  for (const { init } of backend.requests) {
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
    });
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-1');
    // The answer belongs to this account and must not be kept for the next.
    expect(headers.get('Cache-Control')).toBe('no-cache, no-store');
    expect(init.body).toBeUndefined();
  }
});

test('board guests and deleted workspaces are not listed', async () => {
  const api = apiFor(
    answering([
      workspaceJson('member'),
      workspaceJson('guest', { access_type: 'guest' }),
      workspaceJson('gone', { deleted: true }),
    ])
  );
  expect((await api.workspaces()).map(({ id }) => id)).toEqual(['member']);
});

test.each<[string, unknown, number, ApiFailure]>([
  ['401', {}, 401, 'signInAgain'],
  ['a missing second step', { code: 'MFA_REQUIRED' }, 403, 'signInAgain'],
  ['403', {}, 403, 'forbidden'],
  ['429', {}, 429, 'rateLimited'],
  ['500', {}, 500, 'unavailable'],
  ['a redirect to a page', {}, 302, 'unavailable'],
  ['an object instead of a list', { workspaces: [] }, 200, 'malformed'],
  ['a row without an ID', [{ name: 'x' }], 200, 'malformed'],
  ['a row that is no object', [null], 200, 'malformed'],
])('%s is reported', async (_name, body, status, failure) => {
  await expect(
    apiFor(answering(body, status)).workspaces()
  ).rejects.toMatchObject({ failure });
});

test('a web page instead of data is reported', async () => {
  const backend = new FakeBackend({
    [WORKSPACES_PATH]: () => ({ status: 200, body: '<html>' }),
  });
  await expect(apiFor(backend).workspaces()).rejects.toMatchObject({
    failure: 'malformed',
  });
});

test('nothing is sent without a token', async () => {
  const backend = twoWorkspaces();
  await expect(
    apiFor(backend, async () => null).workspaces()
  ).rejects.toMatchObject({ failure: 'signInAgain' });
  await expect(
    apiFor(backend, async () => {
      throw new OfflineError();
    }).workspaces()
  ).rejects.toMatchObject({ failure: 'offline' });
  expect(backend.requests).toEqual([]);
});

test('tasks keep their group, date, priority and board', async () => {
  const { api, workspace } = await personal(
    new FakeBackend({
      [tasksPath('mine', true)]: () =>
        json(
          tasksJson({
            overdue: [taskJson('t-1', { end_date: '2026-12-01T10:00:00Z' })],
            upcoming: [taskJson('t-2', { priority: 'unknown', list: null })],
            completed: [taskJson('t-3')],
            hasMoreCompleted: true,
          })
        ),
    })
  );
  const page = await api.myTasks(workspace, 0);
  expect(page.hasMoreCompleted).toBe(true);
  expect(page.tasks).toMatchObject([
    {
      id: 't-1',
      endDate: new Date('2026-12-01T10:00:00Z'),
      priority: 'high',
      boardId: 'b-1',
      boardName: 'Launch',
      listName: 'Doing',
      completed: false,
    },
    { id: 't-2', endDate: null, priority: null, boardId: null },
    { id: 't-3', completed: true },
  ]);
});

test('an account without tasks has no completed group', async () => {
  const { api, workspace } = await personal(
    new FakeBackend({
      [tasksPath('mine', true)]: () =>
        json({ overdue: [], today: [], upcoming: [] }),
    })
  );
  expect(await api.myTasks(workspace, 0)).toEqual({
    tasks: [],
    hasMoreCompleted: false,
  });
});

test.each([
  ['a missing group', { overdue: [], today: [] }],
  ['a task without an ID', tasksJson({ today: [{ name: 'x' }] })],
  ['a wrong date', tasksJson({ today: [taskJson('t', { end_date: 'soon' })] })],
])('%s is not shown as an empty list', async (_name, body) => {
  const { api, workspace } = await personal(
    new FakeBackend({ [tasksPath('mine', true)]: () => json(body) })
  );
  await expect(api.myTasks(workspace, 0)).rejects.toMatchObject({
    failure: 'malformed',
  });
});
