import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { type Chosen, searchTable } from '../src/main/search/table.ts';
import type { Store } from '../src/main/this-mac/store.ts';
import type { AppId } from '../src/shared/apps/list.ts';
import { aMac, event, task } from './this-mac-help.ts';

const FAILED = { ok: false, why: 'failed' };
const REFUSED = { ok: false, why: 'not-allowed' };
const DONE = { ok: true, value: null };
const soon = () => new Promise((resolve) => setImmediate(resolve));

type Row = { kind: string; id: string; name: string; line: string };

async function aBox(t: TestContext) {
  const { begin } = await aMac(t);
  const { store } = await begin();
  const list = store.lists()[0]?.id ?? '';
  const now = {
    is: 'ready',
    store: store as Store | null,
    isOn: true,
    isOpen: true,
    apps: ['tasks', 'calendar'] as AppId[],
  };
  const opened: Chosen[] = [];
  const apps: string[] = [];
  let closed = 0;
  const table = searchTable({
    mac: {
      situation: async () => ({ is: now.is }) as never,
      get store() {
        return now.store;
      },
    },
    isOn: () => now.isOn,
    has: (app) => now.apps.includes(app),
    open: (chosen) => opened.push(chosen),
    close: () => {
      closed += 1;
    },
    pins: () => ['notes', 'tasks'],
    openApp: (app) => apps.push(app),
  });
  const page = { project: null, isCurrent: () => true };
  const ask = async (name: string, value: unknown = {}) =>
    table.run(name, value, () => now.isOpen, page);
  return {
    ...{ apps, ask, begin, list, now, opened, store, table },
    closed: () => closed,
    find: async (typed: string) => {
      const answer = await ask('search.here', { typed });
      assert.ok(answer.ok);
      return answer.value as Row[];
    },
  };
}

test('the box finds entries of several apps, and a chosen one opens', async (t) => {
  const { ask, find, list, opened, store } = await aBox(t);
  const rice = store.add('task', task(list, 'Buy rice'));
  store.add('event', event('Rice festival', { location: 'Huế' }));
  const found = await find('rice');
  assert.deepEqual(found.map(({ kind }) => kind).sort(), ['event', 'task']);
  assert.deepEqual(Object.keys(found[0] ?? {}).sort(), [
    ...['at', 'id', 'isDone', 'kind', 'line', 'name'],
  ]);
  const chosen = { kind: 'task', id: rice.id };
  assert.deepEqual(await ask('search.open', chosen), DONE);
  await soon();
  assert.deepEqual(opened, [{ app: 'tasks', ...chosen }]);
});

test('an app that can not open here has no rows', async (t) => {
  const { find, list, now, store } = await aBox(t);
  store.add('task', task(list, 'Buy rice'));
  store.add('event', event('Rice festival'));
  now.apps = ['calendar'];
  const kinds = async () => (await find('rice')).map(({ kind }) => kind).sort();
  assert.deepEqual(await kinds(), ['event']);
  now.apps = ['calendar', 'tasks'];
  assert.deepEqual(await kinds(), ['event', 'task']);
});

test('only a click or a key opens something', async (t) => {
  const { table } = await aBox(t);
  assert.deepEqual(table.afterClick, ['search.open', 'search.app']);
});

test('the box knows the apps of the sidebar, and opens an app by its name', async (t) => {
  const { apps, ask } = await aBox(t);
  const pins = await ask('search.pins');
  assert.deepEqual(pins, { ok: true, value: ['notes', 'tasks'] });
  assert.deepEqual(await ask('search.app', { app: 'notes' }), DONE);
  for (const app of ['settings', 'constructor', '/notes', 'https://a.b', 1])
    assert.deepEqual(await ask('search.app', { app }), REFUSED, String(app));
  const extra = { app: 'notes', place: '/x' };
  assert.deepEqual(await ask('search.app', extra), REFUSED);
  await soon();
  assert.deepEqual(apps, ['notes']);
});

test('nothing but a known kind and an ID opens', async (t) => {
  const { ask, find, list, now, opened, store } = await aBox(t);
  const { id } = store.add('task', task(list, 'Buy rice'));
  await find('rice');
  for (const value of [
    ...[null, 'task', [], {}, { id }, { kind: 'task' }],
    ...[
      { kind: 'task', id, place: '/notes' },
      { kind: 'task', id: '../x' },
    ],
    ...[
      { kind: 'constructor', id },
      { kind: 'tasks', id },
      { kind: ['task'], id },
    ],
    // Another kind has no entry with this ID.
    { kind: 'event', id },
    { kind: 'task', id: '00000000-0000-4000-8000-000000000000' },
  ])
    assert.deepEqual(await ask('search.open', value), REFUSED);
  // An app that has no page here, or was switched off.
  now.apps = ['calendar'];
  assert.deepEqual(await ask('search.open', { kind: 'task', id }), REFUSED);
  await soon();
  assert.deepEqual(opened, []);
});

test('what went to the trash since then does not open', async (t) => {
  const { ask, find, list, opened, store } = await aBox(t);
  const { id } = store.add('task', task(list, 'Buy rice'));
  await find('rice');
  store.remove('task', id);
  assert.deepEqual(await ask('search.open', { kind: 'task', id }), REFUSED);
  await soon();
  assert.deepEqual(opened, []);
});

test('what was found in one planner does not open in another', async (t) => {
  const { ask, begin, find, list, now, opened, store } = await aBox(t);
  const { id } = store.add('task', task(list, 'Buy rice'));
  const chosen = { kind: 'task', id };
  // Before anything was searched there is nothing to choose.
  assert.deepEqual(await ask('search.open', chosen), REFUSED);
  await find('rice');
  const other = await begin();
  now.store = other.store;
  assert.deepEqual(await ask('search.open', chosen), REFUSED);
  now.store = null;
  assert.deepEqual(await ask('search.open', chosen), REFUSED);
  await soon();
  assert.deepEqual(opened, []);
  // Control: back in the first one it opens.
  now.store = store;
  assert.deepEqual(await ask('search.open', chosen), DONE);
});

test('a planner that can not be read never looks empty', async (t) => {
  const { ask, now } = await aBox(t);
  now.store = null;
  for (const is of ['key-refused', 'damaged', 'closed', 'too-new']) {
    now.is = is;
    assert.deepEqual(await ask('search.here', { typed: 'rice' }), FAILED, is);
  }
  // Before the first entry there really is nothing.
  now.is = 'ready';
  const answer = await ask('search.here', { typed: 'rice' });
  assert.deepEqual(answer, { ok: true, value: [] });
});

test('a lock or another planner during the search gives no result', async (t) => {
  const { ask, list, now, store } = await aBox(t);
  for (const name of ['Rice', 'Rice cake', 'Rice bowl'])
    store.add('task', task(list, name));
  // The clock runs on with every look, so on any computer the search makes room
  // for others after each entry.
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 10));
  const locked = ask('search.here', { typed: 'rice' }).then((answer) => ({
    answer,
    isOpen: now.isOpen,
  }));
  setImmediate(() => {
    now.isOpen = false;
  });
  // It came in the middle: the search had begun, and had no answer yet.
  assert.deepEqual(await locked, { answer: FAILED, isOpen: false });
  now.isOpen = true;
  const changed = ask('search.here', { typed: 'rice' }).then((answer) => ({
    answer,
    planner: now.store,
  }));
  setImmediate(() => {
    now.store = null;
  });
  assert.deepEqual(await changed, { answer: FAILED, planner: null });
});

test('switched off, every call is refused', async (t) => {
  const { ask, closed, list, now, opened, store, table } = await aBox(t);
  const { id } = store.add('task', task(list, 'Buy rice'));
  await ask('search.here', { typed: 'rice' });
  now.isOn = false;
  const values: Record<string, unknown> = {
    'search.here': { typed: 'rice' },
    'search.open': { kind: 'task', id },
  };
  for (const name of table.names)
    assert.deepEqual(await ask(name, values[name]), FAILED, name);
  await soon();
  assert.deepEqual([opened.length, closed()], [0, 0]);
});

test('typed words must be a short text, and harmful ones stay a text', async (t) => {
  const { ask, find, list, store } = await aBox(t);
  for (const value of [{}, { typed: 1 }, { typed: 'x'.repeat(1_001) }, null])
    assert.deepEqual(await ask('search.here', value), REFUSED);
  const extra = { typed: 'rice', kind: 'note' };
  assert.deepEqual(await ask('search.here', extra), REFUSED);
  const name = 'Rice <img src=x onerror=alert(1)>';
  store.add('task', task(list, name));
  assert.deepEqual(
    (await find('rice')).map((one) => one.name),
    [name]
  );
});
