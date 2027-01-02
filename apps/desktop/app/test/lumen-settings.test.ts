import { nativeContract } from '../src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { lumenSettings } from '../src/main/lumen-settings/table.ts';
import {
  deletedOf,
  historyOf,
  keepsOf,
  profileOf,
  projectsOf,
} from '../src/main/lumen-settings/values.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';

const ws = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const project = { id, name: 'Example' };
const directory = {
  root: id,
  workspaces: [
    {
      id: ws,
      name: 'Demo',
      projects: [{ ...project, workspaceId: ws, internal: 'hidden' }],
    },
  ],
};
const categories = [
  'logs',
  'usage',
  'analytics',
  'audit',
  'versions',
  'snapshots',
  'chat',
  'media',
];
const retention = categories.map((category) => ({
  category,
  keep: 30,
  bytes: 1024,
}));
const me = {
  name: 'A',
  role: null,
  about: null,
  goals: null,
  focus: null,
  people: null,
  preferences: null,
};
const gone = '33333333-3333-4333-8333-333333333333';
const deleted = {
  days: 30,
  projects: [
    { ...project, workspace: 'Demo', deletedAt: 5, first: true },
    { id: gone, name: 'Old', workspace: 'Demo', deletedAt: 5, size: 'hidden' },
  ],
};
const sample: Record<string, unknown> = {
  '/api/deleted-projects': deleted,
  '/api/workspaces': directory,
  '/api/collections': [
    {
      id: 'one',
      name: 'Collection',
      count: 1,
      fields: [{ type: 'text', label: 'Name', options: ['hidden'] }],
    },
  ],
  '/api/backups': { backups: [{ createdAt: 5, size: 10, name: 'hidden' }] },
  '/api/retention': retention,
  '/api/audit': {
    events: [
      {
        actor: 'user',
        action: 'hidden',
        outcome: 'hidden',
        ts: 3,
        entity: 'hidden',
      },
    ],
  },
  '/api/mind/profile': { me, complete: 0, organization: 'hidden' },
};
const names = ['projects', 'datasets', 'data', 'history', 'profile'];
function fixture(t: TestContext) {
  const engine = {
    origin: 'https://example.invalid',
    secret: 'fake',
    version: '0.7.0',
    contract: nativeContract as unknown,
  };
  const state = {
    running: true,
    starts: 0,
    projects: 0,
    open: true,
    same: true,
    here: true,
    engine,
    reply: async (path: string) => sample[path],
  };
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, request: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push(path);
      assert.equal(new URL(url).origin, engine.origin);
      assert.equal(
        new Headers(request.headers).get('x-lumen-project'),
        ['/api/workspaces', '/api/deleted-projects'].includes(path) ? null : id
      );
      assert.equal(request.body, undefined);
      assert.equal(request.method, 'GET');
      assert.equal(request.redirect, 'error');
      return Response.json(await state.reply(path));
    }
  );
  const table = lumenSettings({
    engine: () => (state.running ? state.engine : null),
    isOpen: () => state.open,
    start: async () => {
      state.starts++;
      return false;
    },
    turn: () => () => state.same,
    project: async () => {
      state.projects++;
      return id;
    },
  });
  const isCurrent = () => state.here;
  const ask = (name: string, value: unknown = {}) =>
    table.run('lumenSettings.' + name, value, isCurrent, {
      isCurrent,
      project: null,
    });
  return { calls, state, ask };
}

test('only Settings can ask for the five reads, with no fields supplied', async (t) => {
  const { ask, calls } = fixture(t);
  for (const part of [
    ...names,
    'createProject',
    'renameProject',
    'clearLogs',
    'restore',
    'x',
  ]) {
    const name = 'lumenSettings.' + part;
    assert.equal(
      mayAsk('settings', 'settings', name, {}),
      names.includes(part)
    );
    for (const app of [
      ...APP_IDS,
      'home',
      'apps',
      'notifications',
      'team',
    ] as const)
      assert.equal(mayAsk('apps', app, name, {}), false);
    assert.equal(mayAsk('search', 'search', name, {}), false);
    assert.deepEqual(
      await ask(part, names.includes(part) ? { project: id } : {}),
      { ok: true, value: { code: 'invalid_request' } }
    );
  }
  assert.deepEqual(calls, []);
});

test('all five reads project the fixed fields and omit unrelated values', async (t) => {
  const { ask, calls } = fixture(t);
  for (const name of names) {
    const answer = await ask(name);
    assert.ok(answer.ok);
    assert.ok(Object.hasOwn(answer.value as object, 'value'));
    assert.doesNotMatch(JSON.stringify(answer), /hidden|fake/);
  }
  assert.deepEqual([...new Set(calls)].sort(), Object.keys(sample).sort());
});

for (const flag of ['same', 'open', 'here'] as const)
  test(
    'stop before retention when ' + flag + ' changes during the backup read',
    async (t) => {
      const { ask, state, calls } = fixture(t);
      state.reply = async (path) => {
        if (path === '/api/backups') state[flag] = false;
        return sample[path];
      };
      assert.deepEqual(await ask('data'), {
        ok: true,
        value: { code: 'cancelled' },
      });
      assert.deepEqual(calls, ['/api/workspaces', '/api/backups']);
    }
  );

test('reject incomplete answers and bound the history list', () => {
  assert.throws(() => keepsOf(retention.slice(1)));
  assert.throws(() => keepsOf(Array(8).fill(retention[0])));
  assert.throws(() => profileOf({ me: {}, complete: 1 }));
  assert.throws(() => projectsOf({ ...directory, workspaces: [] }));
  const result = historyOf({
    events: Array(201).fill({
      ts: 2,
      actor: 'user',
      action: 'POST /api/backups',
      outcome: 'accepted',
    }),
  });
  assert.equal(result.events.length, 200);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.events[0], {
    at: 2,
    by: 'user',
    what: 'backup-created',
    isDone: true,
  });
});

test('replace action templates with fixed words, without guessing an outcome', () => {
  const rows = ['PUT /api/mind/profile/:kind', 'PUT /private'].map(
    (action) => ({ ts: 5, actor: 'system', action, outcome: 'unknown' })
  );
  assert.deepEqual(historyOf({ events: rows }).events, [
    { at: 5, by: 'system', what: 'profile-updated', isDone: null },
    { at: 5, by: 'system', what: 'other', isDone: null },
  ]);
});

test('a replaced engine stops the read before the second request', async (t) => {
  const { ask, state, calls } = fixture(t);
  state.reply = async (path) => {
    state.engine = { ...state.engine, secret: 'replaced' };
    return sample[path];
  };
  assert.deepEqual(await ask('profile'), {
    ok: true,
    value: { code: 'offline' },
  });
  assert.deepEqual(calls, ['/api/workspaces']);
});

test('an incompatible version makes no requests', async (t) => {
  const { ask, state, calls } = fixture(t);
  state.engine.contract = null;
  assert.deepEqual(await ask('projects'), {
    ok: true,
    value: { code: 'other_version' },
  });
  assert.deepEqual(calls, []);
});

test('bad retention data cannot expose a partial backup list or the raw failure', async (t) => {
  const { ask, state } = fixture(t);
  state.reply = async (path) =>
    path === '/api/retention' ? [{ category: 'private' }] : sample[path];
  assert.deepEqual(await ask('data'), { ok: true, value: { code: 'failed' } });
});

test('history distinguishes known outcomes from unfamiliar ones', () => {
  const outcomes = [
    'accepted',
    'done',
    'agreed',
    'on',
    'off',
    'until_deleted',
    'days_30',
    'error',
    'days_',
    'days_30other',
    'unexpected',
  ];
  const events = outcomes.map((outcome) => ({
    actor: 'user',
    action: 'example',
    outcome,
    ts: 1,
  }));
  assert.deepEqual(
    historyOf({ events }).events.map((row) => row.isDone),
    [true, true, true, true, true, true, true, false, null, null, null]
  );
});

test('opening any Settings page leaves a stopped engine alone', async (t) => {
  const { state, ask, calls } = fixture(t);
  state.running = false;
  for (const name of names) {
    assert.deepEqual(await ask(name), {
      ok: true,
      value: { code: 'not_running' },
    });
  }
  assert.equal(state.starts, 0);
  assert.equal(state.projects, 0);
  assert.deepEqual(calls, []);
  state.running = true;
  assert.deepEqual(await ask('projects'), {
    ok: true,
    value: {
      value: { ...projectsOf(directory), deleted: deletedOf(deleted).projects },
    },
  });
  assert.equal(state.starts, 0);
});

test('the list of projects is there also when the one in use is gone', async (t) => {
  const { state, ask } = fixture(t);
  state.reply = async (path) =>
    path === '/api/workspaces' ? { ...directory, opens: gone } : sample[path];
  const answer = await ask('projects');
  assert.ok(answer.ok);
  const { value } = answer.value as { value: { opens: unknown } };
  assert.equal(value.opens, null);
  assert.equal(state.projects, 0, 'it needs no project of its own');
});

test('a deleted project says until when it can come back, the first one always', () => {
  assert.deepEqual(deletedOf(deleted), {
    days: 30,
    projects: [
      { ...project, workspace: 'Demo', until: null },
      {
        ...{ id: gone, name: 'Old', workspace: 'Demo' },
        until: 5 + 30 * 86_400_000,
      },
    ],
  });
  assert.throws(() => deletedOf({ ...deleted, days: 0 }));
});
