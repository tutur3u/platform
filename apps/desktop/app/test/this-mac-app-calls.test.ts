import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { App } from '../src/main/this-mac/apps/app.ts';
import {
  addWithin,
  readEntry,
  removeEntry,
} from '../src/main/this-mac/apps/entries.ts';
import { APPS } from '../src/main/this-mac/apps/list.ts';
import type { AppActions } from '../src/main/this-mac/calls.ts';
import { examine, meta } from '../src/main/this-mac/database.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, task, written } from './this-mac-help.ts';

const page = (title: string) => ({
  title,
  content: written(''),
  parent: null,
  position: 0,
  archived: 0,
});

// No app has a call that writes yet, so Docs gets two before the calls load.
const docs = APPS.find(({ kinds }) => kinds.some(({ kind }) => kind === 'doc'));
assert.ok(docs);
const calls = docs.calls as App['calls'];
calls.writeDoc = {
  fields: ['fields'],
  empty: null,
  write: (store, { fields }, at) =>
    addWithin(store, 'doc', fields as Record<string, unknown>, at).id,
};
calls.addDoc = {
  fields: ['id', 'fields'],
  empty: null,
  adds: 'docs',
  write(store, { id, fields }, at) {
    const own = String(id);
    if (readEntry(store, 'doc', own)) return own;
    return addWithin(store, 'doc', fields as Record<string, unknown>, at, own)
      .id;
  },
};
calls.writeNothing = { fields: [], empty: null, write: () => null };
// Notes are another kind, so this makes a second table.
calls.writeRoom = {
  fields: [],
  empty: null,
  write: (store) => store.makeRoom('note'),
};
const { createCalls } = await import('../src/main/this-mac/calls.ts');

async function aPage(t: TestContext, given?: Awaited<ReturnType<typeof aMac>>) {
  t.mock.method(console, 'warn', () => {});
  const mac = given ?? (await aMac(t));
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
  const call = createCalls(thisMac, {} as AppActions, () => (time += 1000));
  const why = async (name: string, value: object) => {
    const answer = await call(name, value);
    return answer.ok ? 'ok' : answer.why;
  };
  const begin = async () => {
    const store = await thisMac.storeToWrite();
    const { id } = store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
    const places = join(mac.root, 'places');
    const folder = join(places, readdirSync(places)[0] ?? '');
    const all = () => readdirSync(join(folder, 'copies'));
    const formats = () => all().filter((name) => name.includes('format'));
    return { store, task: id, folder, formats };
  };
  return { mac, thisMac, root: mac.root, why, begin };
}

test('a first entry that is refused leaves no copy and no new format', async (t) => {
  const { why, begin } = await aPage(t);
  const { store, folder, formats } = await begin();
  const tables = store.db.prepare('SELECT count(*) FROM sqlite_schema').pluck();
  const before = tables.get();
  for (let one = 0; one < 4; one++) {
    const parent = '00000000-0000-4000-8000-00000000000a';
    const lost = { ...page('Lost'), parent };
    assert.equal(await why('writeDoc', { fields: lost }), 'not-allowed');
    assert.equal(await why('writeDoc', { fields: {} }), 'not-allowed');
  }
  assert.deepEqual(formats(), []);
  assert.equal(meta(store.db, 'format'), '1');
  assert.equal(tables.get(), before);

  assert.equal(await why('writeDoc', { fields: page('Kept') }), 'ok');
  assert.equal(await why('writeDoc', { fields: page('Later') }), 'ok');
  // Tried once and kept once: there are two, and one copy from before.
  const titles = store.db.prepare('SELECT title FROM docs ORDER BY title');
  assert.deepEqual(titles.pluck().all(), ['Kept', 'Later']);
  assert.equal(formats().length, 1);
  assert.equal(meta(store.db, 'format'), '4');
  const place = meta(store.db, 'place') ?? '';
  assert.equal(folder.endsWith(place), true);
  assert.equal(examine(store.db, place).state, 'good');
});

test('only a change that makes a new table leaves a copy', async (t) => {
  const { why, begin } = await aPage(t);
  const { store, formats } = await begin();
  for (let one = 0; one < 3; one++)
    assert.equal(await why('writeNothing', {}), 'ok');
  assert.deepEqual(formats(), []);
  assert.equal(await why('writeDoc', { fields: page('First') }), 'ok');
  assert.equal(formats().length, 1);
  assert.equal(await why('writeNothing', {}), 'ok');
  assert.equal(formats().length, 1);
  // The table of its app is there by now, but not the one that it makes.
  assert.equal(await why('writeRoom', {}), 'ok');
  assert.equal(store.hasTable('notes'), true);
  assert.equal(formats().length, 2);
  assert.equal(await why('writeRoom', {}), 'ok');
  assert.equal(formats().length, 2);
});

test('if the copy fails, nothing is saved, and later it works', async (t) => {
  const { why, begin } = await aPage(t);
  const { store, folder, formats } = await begin();
  const copies = join(folder, 'copies');
  // The copy of the day is made before the second change, and its folder too.
  store.add('task', task(store.lists()[0]?.id ?? '', 'Tea'));
  const before = store.used();
  chmodSync(copies, 0o500);
  try {
    assert.notEqual(await why('writeDoc', { fields: page('Lost') }), 'ok');
  } finally {
    // Not in t.after: the folder of the test is gone by then.
    chmodSync(copies, 0o700);
  }
  assert.deepEqual(formats(), []);
  assert.equal(store.hasTable('docs'), false);
  assert.equal(meta(store.db, 'format'), '1');
  assert.deepEqual(store.used(), before);
  assert.equal(await why('writeDoc', { fields: page('Kept') }), 'ok');
  assert.equal(formats().length, 1);
  assert.equal(
    store.db.prepare('SELECT title FROM docs').pluck().get(),
    'Kept'
  );
});

test('an app adds right after the start, before anything was looked at', async (t) => {
  const first = await aPage(t);
  await first.begin();
  assert.equal(await first.why('writeDoc', { fields: page('First') }), 'ok');
  first.thisMac.close();
  const { thisMac, why } = await aPage(t, first.mac);
  assert.equal(thisMac.store, null);
  const id = '00000000-0000-4000-8000-00000000000d';
  assert.equal(await why('addDoc', { id, fields: page('Second') }), 'ok');
});

test('an app cannot add with an ID that is known elsewhere', async (t) => {
  const { thisMac, root, why, begin } = await aPage(t);
  const id = '00000000-0000-4000-8000-00000000000b';
  const add = (own: unknown, title = 'Page') =>
    why('addDoc', { id: own, fields: page(title) });
  // It needs others of its app, so nothing is made for it.
  assert.equal(await add(id), 'failed');
  assert.equal(existsSync(root), false);
  assert.equal(thisMac.store, null);
  const { store, task: other, formats } = await begin();
  assert.equal(await add(id), 'failed');
  assert.deepEqual(formats(), []);

  assert.equal(await why('writeDoc', { fields: page('First') }), 'ok');
  assert.equal(await add(other), 'not-allowed');
  assert.equal(await add('00000000-0000-8000-8000-00000000000c'), 'failed');
  assert.equal(await add(null), 'failed');
  assert.equal(await add(id), 'ok');
  // The same again is for the call itself. Here it adds nothing.
  assert.equal(await add(id, 'Another'), 'ok');
  assert.equal(readEntry(store, 'doc', id)?.title, 'Page');
  assert.equal(store.db.prepare('SELECT count(*) FROM docs').pluck().get(), 2);
  removeEntry(store, 'doc', id);
  assert.equal(await add(id), 'not-allowed');
});

test('an app adds only to the planner that is open when it writes', async (t) => {
  const { thisMac, why, begin } = await aPage(t);
  const { store } = await begin();
  assert.equal(await why('writeDoc', { fields: page('First') }), 'ok');
  const other = await aPage(t);
  const { store: opened, task: known } = await other.begin();
  // Another one is opened between the first look and the change.
  t.mock.method(thisMac, 'storeToWrite', async () => opened);
  const add = (id: string) => why('addDoc', { id, fields: page('Lost') });
  assert.equal(await add('00000000-0000-4000-8000-00000000000e'), 'failed');
  assert.equal(opened.hasTable('docs'), false);
  // Now it has pages of its own, but this ID is one of its tasks.
  assert.equal(await other.why('writeDoc', { fields: page('Own') }), 'ok');
  assert.equal(await add(known), 'not-allowed');
  for (const one of [store, opened])
    assert.equal(one.db.prepare('SELECT count(*) FROM docs').pluck().get(), 1);
});
