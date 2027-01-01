import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { HereHome } from '../src/main/home/here.ts';
import {
  askHere,
  HERE_CLICKS,
  HERE_NAMES,
  type HereWindow,
} from '../src/main/home/here-table.ts';
import { Notes } from '../src/main/this-mac/notes.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { FORMATS } from '../src/main/this-mac/formats.ts';
import type { HomeState } from '../src/shared/home.ts';
import { aMac, contact, event, NAMES, note, task } from './this-mac-help.ts';

const NOW = new Date(2026, 11, 30, 12);
const at = (hour: number, day = 30) => new Date(2026, 11, day, hour).getTime();

async function start(t: TestContext) {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  mac.clock.now = NOW;
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  const notes = new Notes(thisMac, () => NOW.getTime());
  let planner: { thisMac: ThisMac; notes: Notes } | null = { thisMac, notes };
  const home = new HereHome(
    () => planner,
    () => NOW.getTime()
  );
  const went: string[] = [];
  const now = { signedIn: false, chat: false };
  const window: HereWindow = {
    isSignedIn: () => now.signedIn,
    hasChat: () => now.chat,
    show: (app, id) => void went.push([app, id].filter(Boolean).join(' ')),
    chat: () => void went.push('chat'),
    signIn: () => void went.push('sign in'),
    habits: () => went.push('habits') > 0,
    website: () => went.push('website') > 0,
  };
  const raw = (name: string, value: unknown) =>
    askHere(home, window, name, value, () => true);
  const ask = (name: string, value: object = {}) =>
    raw(name, { session: home.session, ...value });
  const state = async () => {
    const answer = await raw('home.state', {});
    assert.ok(answer.ok);
    return answer.value as HomeState;
  };
  const rows = async () => {
    const { tasks } = await state();
    assert.ok(tasks.status === 'known');
    return tasks.rows;
  };
  return {
    ...{ ask, home, mac, now, raw, rows, state, thisMac, went },
    lose: () => (planner = null),
  };
}
const fields = (name: string, more = {}) => ({
  ...task('', name),
  list: null,
  ...more,
});

test('an empty planner is an empty Home, and nothing is written by looking', async (t) => {
  const { state, thisMac } = await start(t);
  const { agenda, tasks, recent, here, person, workspace } = await state();
  const none = { status: 'known', rows: [], total: 0, isOld: false };
  assert.deepEqual([agenda, tasks], [none, none]);
  // No number and no chat is made up.
  assert.deepEqual(recent, { status: 'elsewhere' });
  assert.deepEqual([person, workspace], ['', '']);
  assert.deepEqual(here?.lists, []);
  assert.deepEqual(here?.note, { is: 'first' });
  assert.equal(thisMac.store, null);
});

test('it shows today, the open tasks and what belongs to them', async (t) => {
  const { state, thisMac } = await start(t);
  const store = await thisMac.storeToWrite();
  const [list] = store.lists();
  assert.ok(list);
  store.add('event', event('Later', { start: at(15), end: at(16) }));
  store.add('event', event('Early', { start: at(8), end: at(9) }));
  store.add('event', event('Tomorrow', { start: at(8, 31), end: at(9, 31) }));
  const days = { first: '2026-12-29', last: '2026-12-31' };
  store.add('event', event('Trip', { ...days, start: null, end: null }));
  for (let count = 0; count < 9; count += 1)
    store.add('task', task(list.id, `Task ${count}`, { end: at(18) }));
  store.add('task', task(list.id, 'Over', { completed: at(9) }));
  const { agenda, tasks, here } = await state();
  assert.ok(agenda.status === 'known' && tasks.status === 'known');
  assert.deepEqual(
    agenda.rows.map(({ title }) => title),
    ['Trip', 'Early', 'Later']
  );
  // All day until the last midnight, as an account says it.
  const [trip] = agenda.rows;
  assert.equal(trip?.start, new Date(2026, 11, 29).toISOString());
  assert.equal(trip?.end, new Date(2027, 0, 1).toISOString());
  assert.deepEqual([tasks.rows.length, tasks.total], [7, 9]);
  for (const row of tasks.rows) {
    assert.equal(row.due, new Date(at(18)).toISOString());
    assert.equal(row.board, list.name);
    assert.equal(row.canTick, true);
    assert.equal(row.subtasks, undefined);
  }
  assert.deepEqual(
    here?.lists.map(({ id }) => id),
    store.lists().map(({ id }) => id)
  );
});

test('a task is added once, also when its answer was lost', async (t) => {
  const { ask, rows } = await start(t);
  const id = randomUUID();
  const value = { id, fields: fields('Buy rice', { priority: 'high' }) };
  assert.ok((await ask('home.add', value)).ok);
  assert.ok((await ask('home.add', value)).ok);
  const [row, ...others] = await rows();
  assert.deepEqual(others, []);
  assert.deepEqual(
    [row?.key, row?.name, row?.priority],
    [id, 'Buy rice', 'high']
  );
  // Only tasks, and nothing beside them.
  for (const wrong of [
    { id: randomUUID(), kind: 'event', fields: event('No') },
    { id: 'x', fields: fields('No') },
    { fields: fields('No') },
    { id: randomUUID(), fields: fields('No', { state: 'moved' }) },
  ])
    assert.equal((await ask('home.add', wrong)).ok, false);
  assert.equal((await rows()).length, 1);
});

test('a tick finishes a task, and its undo opens it again', async (t) => {
  const { ask, rows } = await start(t);
  const id = randomUUID();
  assert.ok((await ask('home.add', { id, fields: fields('Call') })).ok);
  assert.ok((await ask('home.done', { id, done: true })).ok);
  assert.deepEqual(await rows(), []);
  const done = await ask('home.tasks', { show: 'done' });
  assert.ok(done.ok);
  assert.equal((done.value as unknown[]).length, 1);
  assert.ok((await ask('home.done', { id, done: false })).ok);
  assert.equal((await rows())[0]?.key, id);
});

test('the search finds what Home can open, and nothing of other apps', async (t) => {
  const { ask, thisMac } = await start(t);
  const store = await thisMac.storeToWrite();
  store.add('task', task(store.lists()[0]!.id, 'Garden task'));
  store.add('event', event('Garden event'));
  store.add('note', note('Garden note'));
  store.add('contact', contact('Garden person'));
  // Many that match better take no places from what Home can open.
  for (let count = 0; count < 60; count += 1) store.add('note', note('garden'));
  const answer = await ask('home.find', { typed: 'garden' });
  assert.ok(answer.ok);
  const found = answer.value as { kind: string }[];
  assert.deepEqual(found.map(({ kind }) => kind).sort(), ['event', 'task']);
  const more = { typed: 'garden', kinds: ['note'] };
  assert.equal((await ask('home.find', more)).ok, false);
});

test('without the session of this visit, nothing is read or written', async (t) => {
  const { ask, home, raw, rows, went } = await start(t);
  const old = home.session;
  home.renew();
  assert.notEqual(home.session, old);
  const id = randomUUID();
  const values: Record<string, object> = {
    'home.tasks': { show: 'open' },
    'home.events': { from: 0, to: 1, first: '2026-12-30', last: '2026-12-30' },
    'home.find': { typed: 'a' },
    'home.add': { id, fields: fields('Late') },
    'home.done': { id, done: true },
    'home.below': { id },
    'home.finish': { id },
    'home.reopen': { id, at: 1 },
    'home.note': { what: 'close' },
  };
  assert.deepEqual(Object.keys(values).sort(), [...HERE_NAMES].sort());
  for (const [name, value] of Object.entries(values))
    for (const session of [old, undefined, null, 1])
      assert.equal((await raw(name, { ...value, session })).ok, false, name);
  assert.deepEqual(await rows(), []);
  // Neither does any other call of the planner get through.
  for (const name of ['home.trash', 'home.remove', 'home.lists', 'tasks'])
    assert.equal((await ask(name)).ok, false, name);
  // What changes something, or leads away, needs a click.
  assert.deepEqual([...HERE_CLICKS].sort(), [
    ...['home.add', 'home.done', 'home.finish', 'home.note', 'home.reopen'],
  ]);
  assert.deepEqual(went, []);
});

test('the line about this Mac closes, and can lead to the sign-in', async (t) => {
  const { ask, now, state, went } = await start(t);
  assert.ok((await ask('home.note', { what: 'sign-in' })).ok);
  assert.deepEqual(went, ['sign in']);
  assert.ok((await ask('home.note', { what: 'close' })).ok);
  assert.notEqual((await state()).here?.note?.is, 'first');
  assert.equal((await ask('home.note', { what: 'all' })).ok, false);
  now.signedIn = true;
  now.chat = true;
  const { here } = await state();
  assert.deepEqual([here?.signedIn, here?.hasChat], [true, true]);
});

test('a planner that cannot be read is said, and never shown as empty', async (t) => {
  const { ask, lose, mac, state } = await start(t);
  const id = randomUUID();
  mac.chain.refuse();
  const refused = await ask('home.add', { id, fields: fields('Keep me') });
  assert.deepEqual(
    [refused.ok, 'why' in refused && refused.why],
    [false, 'keychain']
  );
  mac.chain.allow();
  lose();
  const { agenda, tasks } = await state();
  assert.deepEqual([agenda.status, tasks.status], ['failed', 'failed']);
});

test(
  'a task with subtasks says how many are open, and all of them can be finished',
  { skip: !([...FORMATS] as number[]).includes(10) && 'no subtasks yet' },
  async (t) => {
    const { ask, home, rows } = await start(t);
    const [id, one, two] = [randomUUID(), randomUUID(), randomUUID()];
    assert.ok((await ask('home.add', { id, fields: fields('Move') })).ok);
    for (const [own, name] of [
      [one, 'Boxes'],
      [two, 'Van'],
    ] as const) {
      const given = { kind: 'task', fields: fields(name), id: own, parent: id };
      assert.ok((await home.ask('add', given)).ok);
    }
    assert.ok((await ask('home.done', { id: one, done: true })).ok);
    const parent = (await rows()).find(({ key }) => key === id);
    assert.deepEqual(parent?.subtasks, { done: 1, all: 2 });
    const child = (await rows()).find(({ key }) => key === two);
    assert.equal(child?.partOf, 'Move');
    assert.deepEqual(await ask('home.below', { id }), { ok: true, value: 1 });
    const answer = await ask('home.finish', { id });
    assert.ok(answer.ok);
    const { at, tasks } = answer.value as { at: number; tasks: number };
    assert.equal(tasks, 2);
    assert.deepEqual(await rows(), []);
    // The way back opens only what this finished, and not the one before.
    assert.ok((await ask('home.reopen', { id, at })).ok);
    const open = (await rows()).map(({ key }) => key).sort();
    assert.deepEqual(open, [id, two].sort());
  }
);
