import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppsCalls } from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { appsWindow } from '../src/main/apps/window.ts';
import { addEntry, removeEntry } from '../src/main/this-mac/apps/entries.ts';
import { APPS } from '../src/main/this-mac/apps/list.ts';
import type { Desk } from '../src/main/this-mac/desk.ts';
import { holdsAny } from '../src/main/this-mac/held.ts';
import { APP_IDS, type AppId } from '../src/shared/apps/list.ts';
import { appOfKind } from '../src/shared/search/groups.ts';
import { aMac, contact, event, note, task, written } from './this-mac-help.ts';

const PLANNER: readonly AppId[] = ['tasks', 'calendar', 'notes', 'contacts'];
const OTHERS = APPS.flatMap(({ kinds }) => kinds.map(({ kind }) => kind));
/** Every app that can have entries in the planner of this Mac. */
const SAVES = [
  ...new Set([...PLANNER, ...OTHERS.map((kind) => appOfKind(kind))]),
].filter((app) => app !== null);

test('an app has entries here once something is saved, not from the trash', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const held = () => SAVES.filter((app) => holdsAny(store, app));
  // A new planner has two lists, and nobody has written anything yet.
  assert.deepEqual(held(), []);
  const rice = store.add('task', task(list, 'Rice')).id;
  assert.deepEqual(held(), ['tasks']);
  store.add('event', event('Market'));
  store.add('note', note('Shopping'));
  store.add('contact', contact('Lan'));
  assert.deepEqual(held(), PLANNER);
  const doc = {
    ...{ title: 'Trip', content: written('') },
    ...{ parent: null, position: 0, archived: 0 },
  };
  const { id } = addEntry(store, 'doc', doc);
  assert.deepEqual(held(), [...PLANNER, 'docs']);
  removeEntry(store, 'doc', id);
  store.remove('task', rice);
  assert.deepEqual(held(), ['calendar', 'notes', 'contacts']);
  // What has moved to the account is no longer here.
  store.db.prepare("UPDATE contacts SET state = 'moved'").run();
  assert.deepEqual(held(), ['calendar', 'notes']);
});

test('what was ever saved is not called empty when the file cannot be read', async (t) => {
  const { store } = await (await aMac(t)).begin();
  store.add('contact', contact('Lan'));
  const damaged = t.mock.method(store.db, 'prepare', () => {
    throw new Error('database disk image is malformed');
  });
  // The window then offers the app. Of forms there were none.
  assert.throws(() => holdsAny(store, 'contacts'), /malformed/);
  assert.equal(holdsAny(store, 'forms'), false);
  damaged.mock.restore();
});

test('every kind of entry belongs to an app, so none is forgotten', () => {
  assert.ok(OTHERS.length > 0);
  for (const kind of OTHERS) assert.notEqual(appOfKind(kind), null, kind);
});

test('an app that the list does not know may have entries', async (t) => {
  const { store } = await (await aMac(t)).begin();
  assert.equal(holdsAny(store, 'finance'), true);
});

/** The window with a page for every app, and entries in some of them. */
function lend(
  signedIn: boolean | null,
  isHere: boolean,
  held: readonly AppId[] = APP_IDS
) {
  const went: string[] = [];
  const window = appsWindow({
    isSignedIn: () => signedIn,
    isHere: () => isHere,
    marked: () => null,
    desk: { holds: (app: AppId) => held.includes(app) } as Desk,
    workspace: () => 'w1',
    openApp: (app) => went.push(`app ${app}`),
    hasPage: (app) => app !== 'lumen',
    openWeb: (address) => went.push(`web ${address}`),
    openPage: (place) => went.push(`page ${place}`),
    signIn() {},
  });
  const call = createAppsCalls(window, new PinFile('/no/such/folder/bar.json'));
  return { went, call, kept: () => call('state', {})?.kept };
}

test('a task of this Mac opens on this Mac, also while a workspace is open', () => {
  const went: string[] = [];
  let isPlaced = true;
  const window = appsWindow({
    isSignedIn: () => true,
    isHere: () => !isPlaced,
    marked: () => 'tasks',
    desk: { holds: () => true } as unknown as Desk,
    workspace: () => 'w1',
    openApp: (app) => went.push(`app ${app}`),
    hasPage: () => true,
    isPlaced: (app) => isPlaced && app === 'tasks',
    chooseHere(then) {
      went.push('this Mac');
      then();
    },
    openWeb: (address) => went.push(`web ${address}`),
    openPage: (place) => went.push(`page ${place}`),
    signIn() {},
  });
  window.showHere('tasks', 'one');
  assert.deepEqual(went.splice(0), ['this Mac', 'page /tasks/one']);
  // The app alone opens in the place that is chosen.
  window.showHere('tasks');
  isPlaced = false;
  window.showHere('tasks', 'one');
  assert.deepEqual(went, ['page /tasks', 'page /tasks/one']);
});

test('with the account chosen, every app with entries here is told and opens', () => {
  const { went, call, kept } = lend(true, false);
  const all = kept() ?? [];
  const others = SAVES.filter((app) => app !== 'tasks');
  for (const app of others) assert.ok(all.includes(app), app);
  // These save nothing here, or have a tile of their own.
  for (const app of [
    ...['lumen', 'chat', 'worlds', 'tools', 'lms', 'storefront', 'tasks'],
  ])
    assert.ok(!all.includes(app as AppId), app);
  for (const app of all) {
    went.length = 0;
    call('openHere', { app });
    assert.deepEqual(went, [`page /${app}`]);
  }
  assert.deepEqual(lend(true, false, ['notes']).kept(), ['notes']);
  assert.deepEqual(lend(true, false, []).kept(), []);
});

test('nothing is told twice: this Mac is chosen, or nobody is signed in', () => {
  assert.deepEqual(lend(true, true).kept(), []);
  assert.deepEqual(lend(false, true).kept(), []);
  assert.deepEqual(lend(null, true).kept(), []);
});
