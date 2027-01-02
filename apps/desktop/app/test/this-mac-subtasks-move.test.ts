import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createCalls } from '../src/main/this-mac/calls.ts';
import { meta } from '../src/main/this-mac/database.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import { textForOthers } from '../src/main/this-mac/for-others.ts';
import { search } from '../src/main/this-mac/search.ts';
import type { Store } from '../src/main/this-mac/store.ts';
import {
  addSubtask,
  finishAll,
  parentOf,
  putBelow,
  subtasksOf,
  tasksFor,
} from '../src/main/this-mac/subtasks.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, task } from './this-mac-help.ts';

type Named = { id: string; name: string };
const NOWHERE = '00000000-0000-4000-8000-000000000000';
const one = (name: string) => {
  const { list: _, ...fields } = task('', name);
  return fields;
};
const names = (rows: object[]) => (rows as Named[]).map(({ name }) => name);
const below = (store: Store, id: string) => names(subtasksOf(store, [id]));

/** Trip has Book and Pack, and Pack has Socks. Move and Rice stand alone. */
async function some(t: TestContext) {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const [here = '', other = ''] = store.lists().map(({ id }) => id);
  const add = (name: string, list = here) => {
    mac.clock.now = new Date(mac.clock.now.getTime() + 1000);
    return store.add('task', task(list, name)).id;
  };
  const [trip, move, rice] = [add('Trip'), add('Move'), add('Rice', other)];
  mac.clock.now = new Date(mac.clock.now.getTime() + 1000);
  const book = addSubtask(store, trip, one('Book')).id;
  const pack = addSubtask(store, trip, one('Pack')).id;
  const socks = addSubtask(store, pack, one('Socks')).id;
  return { ...mac, store, trip, move, rice, book, pack, socks, other };
}

test('a task goes below another one, and Undo puts it back in its place', async (t) => {
  const { store, trip, move, rice, book, other } = await some(t);
  const before = putBelow(store, book, move);
  assert.deepEqual(before, { parent: trip, position: 0 });
  assert.deepEqual(
    [below(store, trip), below(store, move)],
    [['Pack'], ['Book']]
  );
  assert.ok(before);
  putBelow(store, book, before.parent, before.position);
  assert.deepEqual(below(store, trip), ['Book', 'Pack']);
  // It keeps its list, and what is below it comes along.
  assert.equal(putBelow(store, rice, trip), null);
  assert.equal(store.read('task', rice)?.list, other);
  assert.deepEqual(below(store, trip), ['Book', 'Pack', 'Rice']);
  putBelow(store, trip, move);
  assert.deepEqual(below(store, move), ['Trip']);
  assert.deepEqual(below(store, trip), ['Book', 'Pack', 'Rice']);
});

test('a subtask becomes a task of its own, with those below it', async (t) => {
  const { store, trip, pack } = await some(t);
  assert.deepEqual(putBelow(store, pack, null), { parent: trip, position: 1 });
  assert.deepEqual(parentOf(store, pack), {});
  assert.deepEqual(
    [below(store, trip), below(store, pack)],
    [['Book'], ['Socks']]
  );
  assert.equal(putBelow(store, pack, null), null);
});

test('no move makes a circle, or uses what is in the trash or not there', async (t) => {
  const { store, trip, move, book, pack, socks } = await some(t);
  store.remove('task', book);
  for (const [id, parent] of [
    [trip, trip],
    [trip, socks],
    [move, book],
    [book, move],
    [book, null],
    [move, NOWHERE],
    [NOWHERE, move],
    [NOWHERE, null],
  ] as const)
    assert.throws(() => putBelow(store, id, parent), NotAllowed);
  assert.deepEqual(below(store, trip), ['Pack']);
  assert.deepEqual(below(store, pack), ['Socks']);
  assert.deepEqual(parentOf(store, move), {});
});

test('only tasks that can go there are there to choose from', async (t) => {
  const { store, trip, move, rice, pack, socks } = await some(t);
  const as = (id: string | null, which: 'parent' | 'child', found?: string[]) =>
    names(tasksFor(store, id, which, found));
  // Those that changed last come first.
  assert.deepEqual(as(null, 'parent').slice(-3), ['Rice', 'Move', 'Trip']);
  assert.deepEqual(as(trip, 'parent').sort(), ['Move', 'Rice']);
  assert.deepEqual(as(pack, 'parent').sort(), ['Book', 'Move', 'Rice']);
  assert.deepEqual(as(trip, 'child').sort(), ['Move', 'Rice', 'Socks']);
  assert.deepEqual(as(socks, 'child').sort(), ['Book', 'Move', 'Rice']);
  // As the search found them.
  assert.deepEqual(as(trip, 'child', [rice, trip, move]), ['Rice', 'Move']);
  finishAll(store, rice);
  store.remove('task', move);
  assert.deepEqual(as(trip, 'parent'), []);
  assert.deepEqual(as(trip, 'child', [rice, move]), []);
  for (let i = 0; i < 25; i++)
    store.add('task', task(store.lists()[0]?.id ?? '', `More ${i}`));
  assert.equal(as(trip, 'parent').length, 20);
});

test('search and the table for spreadsheets say what a subtask is part of', async (t) => {
  const { store, trip } = await some(t);
  const [book] = (await search(store, 'book')) ?? [];
  assert.equal(book?.partOf, 'Trip');
  const [alone] = (await search(store, 'trip')) ?? [];
  assert.equal(alone?.id, trip);
  assert.equal('partOf' in (alone ?? {}), false);
  const [head = '', ...rows] = textForOthers(store, 'csv').split('\r\n');
  assert.ok(head.endsWith(',"completed","parent"'));
  assert.ok(rows.find((row) => row.startsWith('"Book"'))?.endsWith(',"Trip"'));
  assert.ok(rows.find((row) => row.startsWith('"Trip"'))?.endsWith(',""'));

  const mac = await aMac(t);
  const plain = (await mac.begin()).store;
  plain.add('task', task(plain.lists()[0]?.id ?? '', 'Rice'));
  assert.equal(textForOthers(plain, 'csv').includes('"parent"'), false);
});

test('the page moves tasks and looks for them', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed: (error) => mac.warnings.push(error),
  });
  t.after(() => thisMac.close());
  let time = 0;
  const call = createCalls(thisMac, {} as never, () => (time += 1000));
  const ask = async (name: string, value: object) => {
    const answer = await call(name, value);
    assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
    return answer.value as any;
  };
  const empty = { id: null, as: 'parent', typed: '' };
  assert.deepEqual(await ask('tasksFor', empty), []);
  const add = async (name: string): Promise<string> =>
    (await ask('add', { kind: 'task', fields: { ...one(name), list: null } }))
      .id;
  const [trip, book] = [await add('Trip'), await add('Book')];
  // Looking changes nothing, and neither does what leaves all as it is.
  const store = () => thisMac.store as Store;
  assert.deepEqual(names(await ask('tasksFor', { ...empty, id: book })), [
    'Trip',
  ]);
  await ask('putBelow', { id: book, parent: null });
  assert.equal(meta(store().db, 'format'), '1');
  const first = await ask('putBelow', { id: book, parent: trip });
  assert.deepEqual(first, { before: null, isFirst: true });
  assert.equal(meta(store().db, 'format'), '10');
  const own = await ask('putBelow', { id: book, parent: null });
  assert.deepEqual(own, {
    before: { parent: trip, position: 0 },
    isFirst: false,
  });
  const back = await ask('putBelow', { id: book, ...own.before });
  assert.deepEqual(back, { before: null, isFirst: false });
  const find = (typed: string, id: string | null = null) =>
    ask('tasksFor', { id, as: 'parent', typed });
  assert.deepEqual(names(await find('tri')), ['Trip']);
  assert.deepEqual(names(await find('tri', book)), []);
  assert.deepEqual(names(await find('nothing like it')), []);

  const no = async (name: string, value: object) =>
    assert.equal((await call(name, value)).ok, false, JSON.stringify(value));
  await no('putBelow', { id: trip, parent: book });
  await no('putBelow', { id: 'x', parent: trip });
  await no('putBelow', { id: book, parent: 'x' });
  await no('putBelow', { id: book });
  await no('putBelow', { id: book, parent: null, position: 1 });
  for (const position of [-1, 0.5, '1'])
    await no('putBelow', { id: book, parent: trip, position });
  await no('tasksFor', { ...empty, as: 'both' });
  await no('tasksFor', { ...empty, id: 'x' });
  await no('tasksFor', { ...empty, typed: 'x'.repeat(1001) });
});
