import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  createOwnCalls,
  type OwnTable,
  signInTable,
  storeTable,
} from '../src/main/pages/own-calls.ts';
import {
  addEntry,
  changeEntry,
  removeEntry,
} from '../src/main/this-mac/apps/entries.ts';
import { finishAll } from '../src/main/this-mac/subtasks.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, event, NAMES, task, written } from './this-mac-help.ts';

const failed = { ok: false, why: 'failed' };
const unknown = { ok: false, why: 'unknown' };
const here = { project: null, isCurrent: () => true };
const clicked = { wasClicked: () => true, page: here };
const notClicked = { wasClicked: () => false, page: here };

function aTable(names: string[], more: Partial<OwnTable> = {}) {
  const seen: unknown[][] = [];
  const table: OwnTable = {
    names,
    run(name, value) {
      seen.push([name, value]);
      return { ok: true, value: name };
    },
    ...more,
  };
  return { seen, table };
}

test('a page reaches the names of a table and nothing else', async () => {
  const { seen, table } = aTable(['a.one']);
  const calls = createOwnCalls([table], () => true);
  assert.deepEqual(await calls('a.one', { x: 1 }, notClicked), {
    ok: true,
    value: 'a.one',
  });
  for (const name of ['two', 'toString', '__proto__', '', null, 1, ['a.one']])
    assert.deepEqual(await calls(name, {}, clicked), failed);
  assert.deepEqual(seen, [['a.one', { x: 1 }]]);
  assert.throws(() => createOwnCalls([table, table], () => true));
});

test('what needs a click does nothing without one', async () => {
  let begun = 0;
  const calls = createOwnCalls([signInTable(() => (begun += 1))], () => true);
  assert.deepEqual(await calls('signIn', {}, notClicked), failed);
  assert.equal(begun, 0);
  assert.deepEqual(await calls('signIn', {}, clicked), {
    ok: true,
    value: null,
  });
  assert.equal(begun, 1);
});

test('a locked app answers nothing, also to a call that is under way', async () => {
  let isOpen = false;
  let finish = () => {};
  const { seen, table } = aTable(['fast']);
  const slow: OwnTable = {
    names: ['slow'],
    run: () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, value: 'secret' });
      }),
  };
  const calls = createOwnCalls([table, slow], () => isOpen);
  assert.deepEqual(await calls('fast', {}, clicked), failed);
  assert.deepEqual(seen, []);
  isOpen = true;
  const under = calls('slow', {}, clicked);
  isOpen = false;
  finish();
  // It hears that it can't know, and nothing of the answer.
  assert.deepEqual(await under, unknown);
});

test('what a part itself can’t know stays unknown when the app locks', async () => {
  let isOpen: boolean;
  for (const why of ['unknown', 'failed', 'changed'] as const) {
    isOpen = true;
    const table: OwnTable = {
      names: ['save'],
      run() {
        isOpen = false;
        return { ok: false, why };
      },
    };
    const calls = createOwnCalls([table], () => isOpen);
    const expected = why === 'unknown' ? unknown : failed;
    assert.deepEqual(await calls('save', {}, clicked), expected);
  }
});

test('a script gone wild is stopped, and an error says nothing', async () => {
  let now = 0;
  const { table } = aTable(['ok']);
  const bad: OwnTable = {
    names: ['bad'],
    run() {
      throw new Error('/Users/anna/notes');
    },
  };
  const calls = createOwnCalls(
    [table, bad],
    () => true,
    () => now
  );
  assert.deepEqual(await calls('bad', {}, clicked), failed);
  for (let turn = 0; turn < 299; turn += 1)
    assert.equal((await calls('ok', {}, clicked)).ok, true);
  assert.deepEqual(await calls('ok', {}, clicked), failed);
  now = 10_000;
  assert.equal((await calls('ok', {}, clicked)).ok, true);
});

test('the pages read and write this Mac, but do not move its own screens', async (t) => {
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  const calls = createOwnCalls([storeTable(thisMac)], () => true);
  assert.deepEqual(await calls('tasks', { show: 'open' }, clicked), {
    ok: true,
    value: [],
  });
  for (const name of [
    'state',
    'show',
    'signIn',
    'restart',
    'copyText',
    'closeNote',
  ])
    assert.deepEqual(await calls(name, {}, clicked), failed, name);
  // Both answer with entries of every app. The planner's own screens have them.
  assert.deepEqual(await calls('search', { typed: 'rice' }, clicked), failed);
  assert.deepEqual(await calls('trash', {}, clicked), failed);
  // A call that is new in the store reaches no page before it stands here.
  assert.deepEqual(
    [...storeTable(thisMac).names].sort(),
    `add boards bringBack change changeSeen cmsCollections cmsEntries contacts
     counts docs done events find findContacts finishAll forms hasSubtasks lists notes
     openAgain openBelow presentations putBelow read readVersion remove sheets
     subtasks tasks tasksFor useVersion versions`
      .split(/\s+/)
      .sort()
  );
});

test('the pages of the other apps reach their entries in the store', async (t) => {
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  const calls = createOwnCalls([storeTable(thisMac)], () => true);
  for (const name of [
    ...['notes', 'contacts', 'docs', 'sheets', 'presentations', 'boards'],
    ...['forms', 'cmsCollections', 'cmsEntries'],
  ])
    assert.deepEqual(await calls(name, {}, clicked), { ok: true, value: [] });
  const one = { kind: 'doc', id: '00000000-0000-4000-8000-000000000001' };
  for (const [name, given] of [
    ['find', { kind: 'doc', typed: 'rice' }],
    ['findContacts', { typed: 'rice' }],
    ['versions', one],
  ] as const) {
    const answer = await calls(name, given, clicked);
    assert.deepEqual(answer, { ok: true, value: [] }, name);
    // Neither more nor fewer fields than the call has.
    assert.deepEqual(
      await calls(name, { ...given, more: 1 }, clicked),
      failed,
      name
    );
    assert.deepEqual(await calls(name, {}, clicked), failed, name);
  }
  // What only opened entries have is refused for a task.
  const task = { ...one, kind: 'task' };
  const change = { ...task, fields: { name: 'Rice' }, seen: 1 };
  assert.deepEqual(await calls('changeSeen', change, clicked), failed);
  const used = { ...task, version: 1 };
  assert.deepEqual(await calls('useVersion', used, clicked), failed);
});

test('a table can ask whether the page is still there', async () => {
  let isOpen = true;
  let isHere = true;
  const seen: boolean[] = [];
  const { table } = aTable(['save'], {
    run(_name, _value, isCurrent, from) {
      assert.equal(from, page);
      seen.push(isCurrent());
      isHere = false;
      seen.push(isCurrent());
      isHere = true;
      isOpen = false;
      seen.push(isCurrent());
      return { ok: true, value: 'saved' };
    },
  });
  const calls = createOwnCalls([table], () => isOpen);
  const page = { project: null, isCurrent: () => isHere };
  const asking = { wasClicked: () => true, page };
  assert.deepEqual(await calls('save', {}, asking), unknown);
  assert.deepEqual(seen, [true, false, false]);
  isOpen = true;
  isHere = false;
  assert.deepEqual(await calls('save', {}, asking), unknown);
});

test('only one question or system window at a time, for all parts together', async () => {
  const finish: ((answer: string) => void)[] = [];
  const asking = (name: string): OwnTable => ({
    names: [name, `${name}.quick`],
    asks: [name],
    run: (called) =>
      called === name
        ? new Promise((resolve) =>
            finish.push((value) => resolve({ ok: true, value }))
          )
        : { ok: true, value: 'quick' },
  });
  const calls = createOwnCalls([asking('open'), asking('save')], () => true);
  const first = calls('open', {}, clicked);
  assert.deepEqual(await calls('save', {}, clicked), failed);
  assert.deepEqual(await calls('open', {}, clicked), failed);
  // Everything else goes on.
  assert.equal((await calls('save.quick', {}, clicked)).ok, true);
  finish[0]?.('done');
  assert.deepEqual(await first, { ok: true, value: 'done' });
  const second = calls('save', {}, clicked);
  finish[1]?.('saved');
  assert.deepEqual(await second, { ok: true, value: 'saved' });
  assert.equal(finish.length, 2);
});

const ID = '0b5c9c1e-7d0f-4a55-9d7e-3f1f6d2a9b10';
/** All that a list needs. */
const named = (name: string) => ({
  name,
  status: 'not_started',
  colour: 'GRAY',
});

const aDoc = (title: string) => ({
  ...{ title, content: written('') },
  ...{ parent: null, position: 0, archived: 0 },
});

/** A store with a list, two tasks and a list in the trash, behind the pages. */
async function aStore(t: TestContext) {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  const now = { isOpen: true };
  const table = storeTable(thisMac);
  const calls = createOwnCalls([table], () => now.isOpen);
  const store = await thisMac.storeToWrite();
  const list = store.add('list', named('Rice')).id;
  const chore = store.add('task', task(list, 'Cook')).id;
  const ready = store.add('task', task(list, 'Wash')).id;
  const { at: finished } = finishAll(store, ready);
  const gone = store.add('list', named('Old')).id;
  store.remove('list', gone);
  const doc = addEntry(store, 'doc', aDoc('Trip')).id;
  const { changed_at: seen } = changeEntry(store, 'doc', doc, {
    title: 'Trip 2',
  });
  const lost = addEntry(store, 'doc', aDoc('Lost')).id;
  removeEntry(store, 'doc', lost);
  const all = () => ({
    docs: store.db.prepare('SELECT * FROM docs ORDER BY id').all(),
    ...{ lists: store.all('list'), tasks: store.all('task') },
    subtasks: store.hasTable('subtasks')
      ? store.db.prepare('SELECT * FROM subtasks ORDER BY task').all()
      : [],
    ...{ events: store.all('event'), trash: store.trash() },
  });
  const call = (name: string, value: object) => calls(name, value, clicked);
  const ids = { chore, doc, finished, gone, list, lost, ready, seen };
  return { ...ids, all, call, now, store, table, thisMac };
}
type Filled = Awaited<ReturnType<typeof aStore>>;

/** Every call that writes, with something for it to do. First comes its name. */
const WRITES: Record<string, (has: Filled) => object> = {
  add: () => ({ kind: 'list', id: ID, fields: named('Tea') }),
  change: ({ list }) => ({ kind: 'list', id: list, fields: named('Tea') }),
  done: ({ chore }) => ({ id: chore, done: true }),
  finishAll: ({ chore }) => ({ id: chore }),
  openAgain: ({ finished, ready }) => ({ id: ready, at: finished }),
  putBelow: ({ chore, ready }) => ({ id: ready, parent: chore }),
  remove: ({ list }) => ({ kind: 'list', id: list }),
  bringBack: ({ gone }) => ({ kind: 'list', id: gone }),
  'add doc': () => ({ kind: 'doc', id: ID, fields: aDoc('Tea') }),
  'change doc': ({ doc }) => ({
    ...{ kind: 'doc', id: doc },
    fields: { title: 'Tea' },
  }),
  'changeSeen doc': ({ doc, seen }) => ({
    ...{ kind: 'doc', id: doc, seen },
    fields: { title: 'Tea' },
  }),
  'useVersion doc': ({ doc }) => ({ kind: 'doc', id: doc, version: 1 }),
  'remove doc': ({ doc }) => ({ kind: 'doc', id: doc }),
  'bringBack doc': ({ lost }) => ({ kind: 'doc', id: lost }),
};
const nameOf = (what: string) => what.split(' ')[0] ?? '';
/** These only look. */
const READS = [
  ...['lists', 'counts', 'tasks', 'events', 'read'],
  ...['subtasks', 'openBelow', 'tasksFor', 'hasSubtasks'],
  ...['notes', 'contacts', 'docs', 'sheets', 'presentations', 'boards'],
  ...['forms', 'cmsCollections', 'cmsEntries'],
  ...['find', 'findContacts', 'versions', 'readVersion'],
];

test('each call to the store is known to read or to write', async (t) => {
  const { table } = await aStore(t);
  const known = new Set([...READS, ...Object.keys(WRITES).map(nameOf)]);
  assert.deepEqual([...table.names].sort(), [...known].sort());
});

for (const [what, value] of Object.entries(WRITES)) {
  const name = nameOf(what);
  test(`${what}: locked before the write, nothing is written`, async (t) => {
    const has = await aStore(t);
    const { all, call, now, thisMac } = has;
    const before = all();
    const open = thisMac.storeToWrite.bind(thisMac);
    const late = async () => {
      const store = await open();
      now.isOpen = false;
      return store;
    };
    t.mock.method(thisMac, 'storeToWrite', late, { times: 1 });
    assert.deepEqual(await call(name, value(has)), failed);
    assert.equal(now.isOpen, false);
    assert.deepEqual(all(), before);
    now.isOpen = true;
    assert.equal((await call(name, value(has))).ok, true);
    assert.notDeepEqual(all(), before);
  });

  test(`${what}: locked after the write, it is not called failed`, async (t) => {
    const has = await aStore(t);
    const { all, call, now, store } = has;
    const before = all();
    // An entry that is added goes through the second one.
    for (const way of ['write', 'writeNew'] as const) {
      const write = store[way].bind(store) as (...all: unknown[]) => unknown;
      const last = (...given: unknown[]) => {
        const answer = write(...given);
        now.isOpen = false;
        return answer;
      };
      t.mock.method(store, way, last as never, { times: 1 });
    }
    assert.deepEqual(await call(name, value(has)), unknown);
    assert.equal(now.isOpen, false);
    assert.notDeepEqual(all(), before);
  });
}

test('the same ID again adds nothing, also after a lost answer', async (t) => {
  const { all, call } = await aStore(t);
  const add = (id: unknown, name = 'Tea') =>
    call('add', { kind: 'list', id, fields: named(name) });
  const first = await add(ID);
  assert.ok(first.ok);
  assert.equal((first.value as { id: string }).id, ID);
  const once = all();
  assert.deepEqual(await add(ID), first);
  // What is there stays as it is, whatever comes with the ID.
  assert.deepEqual(await add(ID, 'Coffee'), first);
  assert.deepEqual(all(), once);
  for (const id of ['', 'x', 1, null, {}, ID.toUpperCase(), `${ID}'`])
    assert.deepEqual(await add(id), failed, String(id));
  // Only `add` takes an ID of the page beside its fields.
  assert.deepEqual(await call('lists', { id: ID }), failed);
  assert.deepEqual(all(), once);
});

test('an ID in the trash or of another kind is refused', async (t) => {
  const { all, call, chore, doc, gone, list, lost } = await aStore(t);
  const before = all();
  const refused = { ok: false, why: 'not-allowed', field: 'id' };
  const add = (kind: string, id: string, fields: object) =>
    call('add', { kind, id, fields });
  assert.deepEqual(await add('list', gone, named('Old')), refused);
  assert.deepEqual(await add('list', chore, named('Cook')), refused);
  assert.deepEqual(await add('task', list, task(list, 'Rice')), refused);
  assert.deepEqual(await add('event', chore, event('Cook')), refused);
  assert.deepEqual(await add('doc', lost, aDoc('Lost')), refused);
  assert.deepEqual(await add('doc', list, aDoc('Rice')), refused);
  assert.deepEqual(await add('sheet', doc, aDoc('Trip')), refused);
  assert.deepEqual(await add('list', doc, named('Trip')), refused);
  assert.deepEqual(all(), before);
  // What is there comes back as it is, also for these kinds.
  const first = await add('doc', ID, aDoc('Tea'));
  assert.ok(first.ok);
  assert.deepEqual(await add('doc', ID, aDoc('Coffee')), first);
});
