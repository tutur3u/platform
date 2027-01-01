import assert from 'node:assert/strict';
import {
  existsSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FORMAT,
  openDatabase,
  setMeta,
} from '../src/main/this-mac/database.ts';
import { isLaterKey } from '../src/main/this-mac/keys.ts';
import { aMac, snapshot, task } from './this-mac-help.ts';

/** A place with one task, closed, and where its files are. */
async function used(t: test.TestContext) {
  const mac = await aMac(t);
  const { store, key, place } = await mac.begin();
  const [list] = store.lists();
  assert.ok(list);
  store.add('task', task(list.id, 'One'));
  store.db.close();
  const at = (name: string) => join(place.folder, name);
  const state = async () => (await mac.look(place)).state;
  return {
    ...{ key, place, state, db: at('mac.db') },
    ...{ first: at('mac.key'), second: at('copies/mac.key') },
  };
}

test('only a key file of a later form counts as one', async (t) => {
  const { first, second } = await used(t);
  assert.equal(isLaterKey(first), false);
  rmSync(second);
  assert.equal(isLaterKey(second), false);
  for (const [text, is] of [
    ['Tuturuuu This Mac key 2\nmore', true],
    ['Tuturuuu This Mac key 1\nmore', false],
    ['Tuturuuu This Mac key 2', false],
    ['nonsense', false],
    ['', false],
  ] as const) {
    writeFileSync(second, text);
    assert.equal(isLaterKey(second), is, text);
  }
});

test('a key file of a later version stays, and a damaged one is repaired', async (t) => {
  const { first, second, state } = await used(t);
  const good = readFileSync(first);
  const later = 'Tuturuuu This Mac key 2\nof another form';
  for (const [one, other] of [
    [first, second],
    [second, first],
  ] as const) {
    writeFileSync(one, later);
    assert.equal(await state(), 'good');
    assert.equal(readFileSync(one, 'utf8'), later);
    assert.deepEqual(readFileSync(other), good);
    writeFileSync(one, 'nonsense');
    assert.equal(await state(), 'good');
    assert.deepEqual(readFileSync(one), good);
  }
});

test('a planner of a later version gets no key file back', async (t) => {
  const { db, first, key, place, second, state } = await used(t);
  const opened = openDatabase(db, key);
  setMeta(opened, 'format', FORMAT + 1);
  opened.close();
  rmSync(second);
  const before = snapshot(place.folder);
  assert.equal(await state(), 'too-new');
  assert.equal(existsSync(second), false);
  assert.deepEqual(snapshot(place.folder), before);
  assert.ok(existsSync(first));
});

test('a damaged planner still gets its key file back', async (t) => {
  const { db, first, second, state } = await used(t);
  truncateSync(db, 0);
  rmSync(second);
  assert.equal(await state(), 'gone');
  assert.deepEqual(readFileSync(second), readFileSync(first));
});
