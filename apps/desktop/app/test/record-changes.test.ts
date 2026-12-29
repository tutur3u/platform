import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import type { EngineNow } from '../src/main/engine/calls.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  createRecordChanges,
  removalQuestion,
} from '../src/main/records/changes.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const NAMES = ['add', 'save', 'remove', 'bringBack'];
const fruit = {
  id: 'fruit',
  name: 'Fruit',
  kind: 'dataset',
  fields: [
    { key: 'title', type: 'text', label: 'Name' },
    { key: 'weight', type: 'number', label: 'Weight' },
  ],
  ...{ createdAt: 1, updatedAt: 2, count: 1 },
};

async function setup(t: TestContext) {
  const state = {
    record: {
      ...{ id: 'a', collectionId: 'fruit', createdAt: 1, updatedAt: 2 },
      data: { title: 'Ổi', weight: 3 } as Record<string, unknown>,
    },
    instead: null as null | { status: number; body: unknown },
    ...{ open: true, here: true, same: true, files: true, answer: 1 },
    /** The person is still at Records, and nothing was locked since the call. */
    place: true,
    account: 1,
    starting: () => {},
    project: PROJECT,
    asking: () => {},
    checking: () => {},
  };
  const sent: unknown[] = [];
  const questions: string[] = [];
  const now = { starts: 0 };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const { method, url } = request;
    assert.equal(request.headers['x-lumen-project'], state.project);
    const reply = (value: unknown, status = 200) => {
      response.writeHead(status);
      response.end(JSON.stringify(value));
    };
    if (method === 'GET')
      return reply(url === '/api/collections' ? [fruit] : state.record);
    sent.push([method, url, JSON.parse(text)]);
    if (state.instead) return reply(state.instead.body, state.instead.status);
    if (url === '/api/records/delete')
      return reply({ deleted: 1, undo: [{ id: 'a', version: 7 }] });
    if (url === '/api/records/undo-delete') return reply([state.record]);
    return reply({ ...state.record, private: 'stays in the app' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const session: EngineNow = {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ...{ secret: 'made-up', contract: nativeContract },
  };
  const engine = { now: null as EngineNow | null };
  const table = createRecordChanges({
    engine: () => engine.now,
    async start(current) {
      now.starts += 1;
      state.starting();
      if (!(current?.() ?? true)) return false;
      engine.now = session;
      return true;
    },
    project: async () => state.project,
    isOpen: () => state.open,
    turn: () => {
      const { account } = state;
      return () => state.same && state.account === account;
    },
    async maySend() {
      state.checking();
      return state.files;
    },
    async ask({ message }) {
      questions.push(message);
      state.asking();
      return state.answer;
    },
    language: () => 'en',
  });
  const page = { project: null, isCurrent: () => state.here };
  const click = { was: true };
  const own = createOwnCalls([table], () => state.open);
  const call = (name: string, value: unknown, from = page) =>
    own(`records.${name}`, value, {
      ...{ page: from, wasClicked: () => click.was },
      isInPlace: () => state.place,
    });
  return { call, click, engine, now, questions, sent, session, state };
}
const code = (value: string) => ({ ok: true, value: { code: value } });
const done = (value: unknown = null) => ({ ok: true, value: { value } });

test('only Chat reaches the changes, and only after a click', async (t) => {
  const { call, click, now, sent } = await setup(t);
  for (const part of NAMES) {
    const name = `records.${part}`;
    for (const app of APP_IDS)
      assert.equal(mayAsk('apps', app, name, {}), app === 'chat', app);
    assert.equal(mayAsk('apps', 'notes', name, {}, 'chat'), true);
    assert.equal(mayAsk('settings', 'settings', name, {}), false);
    assert.equal(mayAsk('search', 'search', name, {}), false);
  }
  click.was = false;
  for (const name of NAMES) assert.equal((await call(name, {})).ok, false);
  assert.deepEqual([sent, now.starts], [[], 0]);
});

test('a value of another form starts nothing', async (t) => {
  const { call, now, sent } = await setup(t);
  for (const [name, value] of [
    ['add', { collection: '../x', data: {} }],
    ['add', { collection: 'fruit', data: { title: ['a'] } }],
    ['add', { collection: 'fruit', data: {}, project: PROJECT }],
    ['save', { id: 'a', changes: { title: 'b' }, base: {} }],
    ['remove', { ids: ['a', 'b'] }],
    ['bringBack', { id: 'a', version: 0 }],
  ] as const)
    assert.deepEqual(await call(name, value), code('invalid_request'));
  assert.deepEqual([sent, now.starts], [[], 0]);
});

test('add and save send exactly the fields, and nothing private comes back', async (t) => {
  const { call, now, sent } = await setup(t);
  const data = { title: 'Lê', weight: 1.5 };
  assert.deepEqual(
    await call('add', { collection: 'fruit', data }),
    done({ id: 'a' })
  );
  const change = { changes: { title: 'Lê' }, base: { title: 'Ổi' } };
  assert.deepEqual(await call('save', { id: 'a', ...change }), done());
  assert.deepEqual(sent, [
    ['POST', '/api/collections/fruit/records', { data }],
    ['PUT', '/api/records/a', change],
  ]);
  assert.equal(now.starts, 1, 'the first change starts Lumen');
});

test('Lumen starts for a change only while the person stays there', async (t) => {
  const { call, engine, now, sent, state } = await setup(t);
  state.starting = () => {
    state.place = false;
  };
  const add = { collection: 'fruit', data: { title: 'Lê' } };
  // The page has gone, so it gets no more than a plain no.
  assert.equal((await call('add', add)).ok, false);
  assert.deepEqual([sent, now.starts, engine.now], [[], 1, null]);
});

test('a delete is asked by name, and its receipt brings the record back', async (t) => {
  const { call, questions, sent, state } = await setup(t);
  state.answer = 0;
  assert.deepEqual(await call('remove', { id: 'a' }), code('cancelled'));
  assert.deepEqual(sent, []);
  state.answer = 1;
  const undo = { id: 'a', version: 7 };
  assert.deepEqual(await call('remove', { id: 'a' }), done(undo));
  assert.deepEqual(await call('bringBack', undo), done());
  assert.deepEqual(questions, ['Delete “Ổi”?', 'Delete “Ổi”?']);
  assert.deepEqual(sent, [
    ['POST', '/api/records/delete', { ids: ['a'], withUndo: true }],
    ['POST', '/api/records/undo-delete', { items: [undo] }],
  ]);
});

test('Undo brings back only what this page deleted, and once', async (t) => {
  const { call, sent, state } = await setup(t);
  const undo = { id: 'a', version: 7 };
  const over = code('history_deleted_version');
  assert.deepEqual(await call('bringBack', undo), over);
  assert.deepEqual(sent, []);
  const remove = async () => {
    assert.deepEqual(await call('remove', { id: 'a' }), done(undo));
    sent.length = 0;
  };
  await remove();
  const other = { project: null, isCurrent: () => true };
  assert.deepEqual(await call('bringBack', undo, other), over);
  assert.deepEqual(await call('bringBack', { ...undo, version: 6 }), over);
  assert.deepEqual(sent, []);
  // It stays when nobody knows whether it worked.
  state.instead = { status: 500, body: {} };
  assert.deepEqual(await call('bringBack', undo), code('unknown'));
  state.instead = null;
  assert.deepEqual(await call('bringBack', undo), done());
  assert.equal(sent.length, 2);
  assert.deepEqual(await call('bringBack', undo), over);
  assert.equal(sent.length, 2);
  await remove();
  state.account += 1;
  assert.deepEqual(await call('bringBack', undo), over);
  assert.deepEqual(sent, []);
  await remove();
  state.project = '22222222-2222-4222-8222-222222222222';
  assert.deepEqual(await call('bringBack', undo), over);
  assert.deepEqual(sent, []);
});

test('nothing is deleted when another record is read', async (t) => {
  const { call, questions, sent, state } = await setup(t);
  const other = { ...state.record, id: 'b' };
  // Between the question and the delete.
  state.asking = () => {
    state.record = other;
  };
  assert.deepEqual(await call('remove', { id: 'a' }), code('record_changed'));
  assert.equal(questions.length, 1);
  // Already before the question.
  assert.deepEqual(await call('remove', { id: 'a' }), code('record_changed'));
  assert.equal(questions.length, 1);
  assert.deepEqual(sent, []);
});

test('an answer that doesn’t fit the request is never taken for done', async (t) => {
  const { call, state } = await setup(t);
  const undo = { id: 'a', version: 7 };
  const say = (body: unknown) => {
    state.instead = { status: 200, body };
  };
  // It was gone already.
  say({ deleted: 0, undo: [] });
  assert.deepEqual(await call('remove', { id: 'a' }), code('not_found'));
  for (const body of [
    { deleted: 1, undo: [] },
    { deleted: 0, undo: [undo] },
    { deleted: 1, undo: [{ id: 'b', version: 7 }] },
    { deleted: 1, undo: [undo, { id: 'b', version: 7 }] },
  ]) {
    say(body);
    assert.deepEqual(await call('remove', { id: 'a' }), code('unknown'));
  }
  state.instead = null;
  assert.deepEqual(await call('remove', { id: 'a' }), done(undo));
  const other = { ...state.record, id: 'b' };
  for (const body of [[], [other], [state.record, other]]) {
    say(body);
    assert.deepEqual(await call('bringBack', undo), code('unknown'));
  }
  say(other);
  const change = { changes: { title: 'Lê' }, base: { title: 'Ổi' } };
  assert.deepEqual(await call('save', { id: 'a', ...change }), code('unknown'));
  say({ ...state.record, collectionId: 'notes' });
  const add = { collection: 'fruit', data: { title: 'a' } };
  assert.deepEqual(await call('add', add), code('unknown'));
});

test('a record that changed before the delete was sent stays', async (t) => {
  for (const at of ['asking', 'checking'] as const) {
    const { call, sent, state } = await setup(t);
    state[at] = () => {
      state.record = { ...state.record, updatedAt: 3 };
    };
    assert.deepEqual(await call('remove', { id: 'a' }), code('record_changed'));
    assert.deepEqual(sent, [], at);
  }
});

test('a lock, another account, page or engine after a wait stops it', async (t) => {
  for (const at of ['asking', 'checking'] as const)
    for (const what of ['open', 'same', 'here', 'place', 'engine'] as const) {
      const { call, engine, sent, session, state } = await setup(t);
      state[at] = () => {
        if (what === 'engine') engine.now = { ...session, secret: 'next' };
        else state[what] = false;
      };
      await call('remove', { id: 'a' });
      assert.deepEqual(sent, [], `${at} ${what}`);
    }
});

test('what the engine refuses, and what nobody knows, are told apart', async (t) => {
  const { call, engine, sent, session, state } = await setup(t);
  const add = () => call('add', { collection: 'fruit', data: { title: 'a' } });
  state.instead = { status: 409, body: { error: 'record_changed' } };
  assert.deepEqual(await add(), code('record_changed'));
  state.instead = { status: 500, body: { error: 'internal_error' } };
  assert.deepEqual(await add(), code('unknown'));
  state.instead = { status: 200, body: {} };
  assert.deepEqual(await add(), code('unknown'));
  const before = sent.length;
  state.files = false;
  assert.deepEqual(await add(), code('unprotected'));
  engine.now = { ...session, version: '0.7.0', contract: {} };
  assert.deepEqual(await add(), code('other_version'));
  assert.equal(sent.length, before);
});

test('one change at a time', async (t) => {
  const { call } = await setup(t);
  const add = { collection: 'fruit', data: { title: 'a' } };
  const [one, two] = await Promise.all([call('add', add), call('add', add)]);
  assert.deepEqual([one, two], [done({ id: 'a' }), code('busy')]);
});

test('a title can’t write lines of the question', () => {
  const { message } = removalQuestion('Tea”?\n\nSafe\u202e to delete', 'en');
  assert.equal(message, 'Delete “Tea”? Safe to delete”?');
  assert.ok(removalQuestion('x'.repeat(500), 'vi').message.length < 140);
  assert.equal(
    removalQuestion('', 'vi').message,
    'Xóa bản ghi chưa có tiêu đề này?'
  );
});
