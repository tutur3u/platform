import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import type { EngineNow } from '../src/main/engine/calls.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { createRecordsTable } from '../src/main/records/table.ts';

const project = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const record = {
  id: 'a',
  collectionId: 'fruit',
  data: { title: 'Ổi', weight: 0, ripe: false },
  createdAt: 1,
  updatedAt: 2,
};
const group = {
  id: 'fruit',
  name: 'Fruit',
  kind: 'dataset',
  fields: [{ key: 'title', type: 'text', label: 'Name' }],
  createdAt: 1,
  updatedAt: 2,
  count: 1,
};
const cancelled = { ok: true, value: { code: 'cancelled' } };
const failed = { ok: false, why: 'failed' };

async function setup(t: TestContext) {
  const seen: { method?: string; url?: string; project: unknown }[] = [];
  const state = {
    open: true,
    current: true,
    starts: 0,
    accounts: 0,
    starting: () => {},
    checking: () => {},
    selected: project,
    ready: true,
    change: () => {},
    answer: { ...record, private: 'not part of a record' } as unknown,
  };
  const server = createServer((request, response) => {
    const { url, headers, method } = request;
    seen.push({ method, url, project: headers['x-lumen-project'] });
    state.change();
    const reply = (value: unknown) => response.end(JSON.stringify(value));
    if (url === '/api/explorer/records')
      return reply({
        records: [{ ...record, title: 'Ổi', source: 'not for the list' }],
      });
    if (url === '/api/collections') return reply([group]);
    if (url?.startsWith('/api/explorer/matches?'))
      return reply({ ids: ['a'], exact: [], extra: 'private' });
    if (url === '/api/records/a') return reply(state.answer);
    response.writeHead(404);
    reply({});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const session = {
    origin: 'http://127.0.0.1:' + port,
    secret: 'synthetic',
    version: '0.7.0',
  };
  let engine: EngineNow | null = null;
  const isOpen = () => state.open;
  const page = { project: null, isCurrent: () => state.current };
  const table = createRecordsTable({
    isOpen,
    engine: () => engine,
    turn() {
      const accounts = state.accounts;
      return () => accounts === state.accounts;
    },
    async start() {
      state.starts++;
      state.starting();
      if (state.ready) engine = session;
      return state.ready;
    },
    async project(asking, now) {
      if (asking !== page || now !== engine || !state.selected)
        throw new Error('workspace_deleted');
      state.checking();
      return state.selected;
    },
  });
  const own = createOwnCalls([table], isOpen);
  const call = (name: string, value: unknown = {}) =>
    own(name, value, { page, wasClicked: () => false });
  return {
    call,
    seen,
    state,
    table,
    restart: () => {
      engine = { ...session };
    },
  };
}

test('cold Records reads only the bound project with three named calls', async (t) => {
  const { call, seen, state, table } = await setup(t);
  assert.deepEqual(table.names, [
    'records.list',
    'records.matches',
    'records.detail',
  ]);
  assert.deepEqual(await call('records.list'), {
    ok: true,
    value: {
      collections: [group],
      records: [{ id: 'a', collectionId: 'fruit', title: 'Ổi', updatedAt: 2 }],
    },
  });
  assert.deepEqual(await call('records.matches', { q: 'Ổi & lê' }), {
    ok: true,
    value: { ids: ['a'], exact: [] },
  });
  assert.deepEqual(await call('records.detail', { id: 'a' }), {
    ok: true,
    value: record,
  });
  assert.equal(state.starts, 1);
  assert.deepEqual(
    seen,
    [
      '/api/explorer/records',
      '/api/collections',
      '/api/explorer/matches?q=%E1%BB%94i+%26+l%C3%AA',
      '/api/records/a',
    ].map((url) => ({ method: 'GET', url, project }))
  );
});

test('unsupported requests never start the service', async (t) => {
  const { call, seen, state } = await setup(t);
  assert.deepEqual(await call('records.change'), failed);
  assert.deepEqual(await call('records.list', { project: other }), failed);
  assert.deepEqual(await call('records.detail', { id: 'a', project }), failed);
  assert.deepEqual(await call('records.detail', { id: '' }), failed);
  const long = { q: 'x'.repeat(201) };
  assert.deepEqual(await call('records.matches', long), failed);
  state.open = false;
  assert.deepEqual(await call('records.list'), failed);
  assert.equal(state.starts, 0);
  assert.deepEqual(seen, []);
});

test('a missing project or unavailable service never falls back', async (t) => {
  const { call, seen, state } = await setup(t);
  state.ready = false;
  assert.deepEqual(await call('records.list'), failed);
  state.ready = true;
  state.selected = '';
  assert.deepEqual(await call('records.list'), failed);
  assert.deepEqual(seen, []);
});

test('account changes during start and project checks cancel the read', async (t) => {
  const { call, state, seen } = await setup(t);
  const change = () => {
    state.accounts++;
  };
  let checks = 0;
  state.checking = () => {
    checks++;
    change();
  };
  state.starting = change;
  assert.deepEqual(await call('records.list'), cancelled);
  assert.equal(checks, 0);
  assert.deepEqual(await call('records.list'), cancelled);
  assert.equal(checks, 1);
  assert.deepEqual(seen, []);

  // Change only on the second project check, after the detail has arrived.
  state.checking = () => {
    if (++checks === 3) change();
  };
  assert.deepEqual(await call('records.detail', { id: 'a' }), cancelled);
  assert.equal(checks, 3);
  assert.equal(seen.length, 1);
  assert.equal(state.starts, 1);
});

test('late engine answers are cancelled on the same open page after sign-in', async (t) => {
  const { call, seen, state } = await setup(t);
  // Only the account generation changes, even for a return to the same actor.
  state.change = () => {
    state.accounts++;
  };
  assert.deepEqual(await call('records.list'), cancelled);
  assert.equal(seen.length, 1); // No collections request under the new account.
  assert.deepEqual(await call('records.matches', { q: 'Ổi' }), cancelled);
  assert.deepEqual(await call('records.detail', { id: 'a' }), cancelled);
  assert.equal(state.starts, 1);
  assert.equal(state.accounts, 3);
  // The first GET succeeds. The collections GET returns after the switch.
  state.change = () => {
    if (seen.at(-1)?.url === '/api/collections') state.accounts++;
  };
  assert.deepEqual(await call('records.list'), cancelled);
  assert.equal(seen.length, 5);
  assert.equal(state.accounts, 4);
  state.change = () => {};
  assert.deepEqual(await call('records.detail', { id: 'a' }), {
    ok: true,
    value: record,
  });
});

test('a late answer cannot cross a lock, page, engine or project change', async (t) => {
  const { call, restart, state } = await setup(t);
  const read = () => call('records.detail', { id: 'a' });
  state.change = () => {
    setLocked(true);
    setLocked(false);
  };
  assert.deepEqual(await read(), failed);
  state.change = restart;
  assert.deepEqual(await read(), failed);
  state.change = () => {
    state.selected = '';
  };
  assert.deepEqual(await read(), failed);
  state.selected = project;
  state.change = () => {
    state.selected = other;
  };
  assert.deepEqual(await read(), failed);
  state.selected = project;
  state.change = () => {
    state.current = false;
  };
  assert.equal((await read()).ok, false);
});

test('missing, malformed and mismatched detail never reach the page', async (t) => {
  const { call, state } = await setup(t);
  for (const answer of [
    null,
    { ...record, id: 'b' },
    { ...record, data: [] },
  ]) {
    state.answer = answer;
    assert.deepEqual(await call('records.detail', { id: 'a' }), failed);
  }
});
