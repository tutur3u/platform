import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Changed } from '../src/main/this-mac/apps/entries.ts';
import { setMeta } from '../src/main/this-mac/database.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import type { VisionStore } from '../src/main/vision/store.ts';
import type { Ask, Vision } from '../src/main/vision/vision.ts';
import { snapshot, temporary } from './this-mac-help.ts';
import { boards, goal, photo, picture, textOf, uuid } from './vision-help.ts';

/** The page is still there, and the app is open. */
const yes = () => {};
const A = uuid(100);
const B = uuid(101);
const refusedAt = (field: string) => (error: unknown) =>
  error instanceof NotAllowed && error.field === field;
const photosIn = (store: VisionStore) =>
  store.db.prepare('SELECT id FROM photos ORDER BY id').pluck().all();
/** The one folder with the database, its key and its copies. */
const placeIn = (root: string) => {
  const [id = ''] = readdirSync(join(root, 'places'));
  return join(root, 'places', id);
};
async function withBoard(t: TestContext) {
  const all = boards(t);
  const vision = all.start();
  const store = await vision.storeToWrite(yes);
  store.add(A, { title: 'My year', content: textOf(goal(1)) });
  return { ...all, vision, store };
}
const reopened = async (vision: Vision) => {
  assert.deepEqual(await vision.state(), { is: 'ready' });
  return vision.store as VisionStore;
};

test('looking makes no file, and the first board makes one that is closed to others', async (t) => {
  const { root, start } = boards(t);
  const vision = start();
  assert.deepEqual(await vision.state(), { is: 'ready' });
  assert.equal(vision.store, null);
  assert.equal(existsSync(root), false);
  const store = await vision.storeToWrite(yes);
  const { id } = store.addPhoto(photo('FINDME-PHOTO'));
  store.add(A, {
    title: 'FINDME-TITLE',
    content: textOf(goal(1, { title: 'FINDME-GOAL' }), picture(2, id)),
  });
  // While it is open, too: the log holds what was written last.
  for (const name of Object.keys(snapshot(root))) {
    const path = join(root, name);
    assert.ok(!readFileSync(path).includes('FINDME'), name);
    assert.equal(statSync(path).mode & 0o077, 0, name);
  }
});

test('boards and photos are there after a restart, also without a clean end', async (t) => {
  const { start, folder, chain, vision, store } = await withBoard(t);
  const { id } = store.addPhoto(photo('hill'));
  const seen = store.read(A)?.changed_at ?? 0;
  store.change(A, { content: textOf(goal(1), picture(2, id)) }, seen);
  const before = store.read(A);
  vision.close();
  const second = await reopened(start());
  assert.deepEqual(second.read(A), before);
  assert.deepEqual(second.photos([id, uuid(7)]), [
    { id, data: photo('hill').toString('base64') },
  ]);
  // The app dies in the middle of a change: nothing of it was promised.
  second.db.exec('BEGIN');
  second.db.prepare('UPDATE boards SET title = ?').run('Half');
  const left = temporary(t);
  cpSync(folder, left, { recursive: true });
  second.db.exec('ROLLBACK');
  const third = await reopened(boards(t, left, chain).start());
  assert.deepEqual(third.read(A), before);
});

test('a full disk refuses the change and keeps the last good state', async (t) => {
  const { start, vision, store } = await withBoard(t);
  const pages = store.db.pragma('page_count', { simple: true });
  store.db.pragma(`max_page_count = ${pages}`);
  const full = (error: unknown) =>
    (error as { code?: string }).code === 'SQLITE_FULL';
  assert.throws(() => store.addPhoto(photo('x'.repeat(300_000))), full);
  assert.equal(store.read(A)?.title, 'My year');
  assert.deepEqual(photosIn(store), []);
  vision.close();
  assert.equal((await reopened(start())).read(A)?.title, 'My year');
});

test('the same ID adds once, and a change needs the state that was seen', async (t) => {
  const { store } = await withBoard(t);
  const again = store.add(A, { title: 'Other', content: textOf() });
  assert.equal(again.title, 'My year');
  const { changed_at: seen } = again;
  // The clock stands still, and the number rises all the same.
  const next = store.change(A, { title: 'Our year' }, seen);
  assert.ok(next.changed_at > seen);
  assert.throws(() => store.change(A, { title: 'Late' }, seen), Changed);
  assert.throws(() => store.change(B, { title: 'x' }, seen), refusedAt('id'));
  assert.equal(store.read(A)?.title, 'Our year');
  assert.throws(
    () => store.change(A, { content: '{}' }, next.changed_at),
    refusedAt('content')
  );
});

test('a deleted board comes back whole, or goes for good with its own photos', async (t) => {
  const { store } = await withBoard(t);
  const own = store.addPhoto(photo('own')).id;
  const both = store.addPhoto(photo('both')).id;
  store.add(B, {
    title: 'Trips',
    content: textOf(picture(1, own), picture(2, both)),
  });
  const seen = store.read(A)?.changed_at ?? 0;
  store.change(A, { content: textOf(picture(3, both)) }, seen);
  const before = store.read(B);
  assert.throws(() => store.erase(B), refusedAt('id'));
  store.remove(B);
  assert.deepEqual(
    store.boards().map(({ id }) => id),
    [A]
  );
  assert.deepEqual(
    store.trash().map(({ id }) => id),
    [B]
  );
  assert.throws(() => store.change(B, { title: 'x' }, 1), refusedAt('id'));
  store.bringBack(B);
  assert.deepEqual(store.read(B), before);
  store.remove(B);
  store.erase(B);
  assert.equal(store.read(B), null);
  assert.deepEqual(photosIn(store), [both]);
});

test('after 30 more days of use a deleted board goes by itself', async (t) => {
  const { store, nextDay } = await withBoard(t);
  const { id } = store.addPhoto(photo('hill'));
  store.add(B, { title: 'Trips', content: textOf(picture(1, id)) });
  store.remove(B);
  // A long holiday is no use.
  nextDay(400);
  for (let day = 0; day < 29; day++) {
    store.add(uuid(200 + day), { title: '', content: textOf() });
    nextDay();
  }
  assert.ok(store.read(B));
  // Brought back as the first change of the last day, it is back.
  store.bringBack(B);
  store.add(uuid(300), { title: '', content: textOf() });
  assert.equal(store.read(B)?.deleted_at, null);
  assert.deepEqual(photosIn(store), [id]);
  store.remove(B);
  for (let day = 0; day < 30; day++) {
    nextDay();
    store.add(uuid(400 + day), { title: '', content: textOf() });
  }
  assert.equal(store.read(B), null);
  // Its photo needs no restart to go.
  assert.deepEqual(photosIn(store), []);
});

test('without a copy from today no deleted board goes for good', async (t) => {
  const { root, store, nextDay, warnings } = await withBoard(t);
  store.add(B, { title: 'Trips', content: textOf() });
  store.remove(B);
  const nextChange = () =>
    store.change(A, { title: 'Again' }, store.read(A)?.changed_at ?? 0);
  for (let day = 0; day < 29; day++) {
    nextDay();
    nextChange();
  }
  const folder = join(placeIn(root), 'copies');
  const away = join(placeIn(root), 'elsewhere');
  renameSync(folder, away);
  writeFileSync(folder, 'in the way');
  nextDay();
  nextChange();
  assert.equal(warnings.length, 1);
  assert.ok(store.read(B)?.deleted_at);
  // The next change tries again, and then it goes.
  rmSync(folder);
  renameSync(away, folder);
  nextChange();
  assert.equal(store.read(B), null);
  assert.equal(warnings.length, 1);
});

test('a photo is kept once, stays for every undo, and then goes', async (t) => {
  const { start, vision, store, nextDay } = await withBoard(t);
  const first = store.addPhoto(photo('hill'));
  assert.deepEqual(store.addPhoto(photo('hill')), first);
  assert.equal(photosIn(store).length, 1);
  const content = textOf(picture(2, first.id));
  let seen = store.read(A)?.changed_at ?? 0;
  seen = store.change(A, { content }, seen).changed_at;
  nextDay(60);
  seen = store.change(A, { title: 'Still used' }, seen).changed_at;
  assert.equal(photosIn(store).length, 1);
  seen = store.change(A, { content: textOf() }, seen).changed_at;
  // The board stays open for weeks, and is saved now and then.
  nextDay(60);
  seen = store.change(A, { title: 'Later' }, seen).changed_at;
  seen = store.change(A, { content }, seen).changed_at;
  seen = store.change(A, { content: textOf() }, seen).changed_at;
  assert.equal(photosIn(store).length, 1);
  // The steps to undo end with the app.
  vision.close();
  const next = await reopened(start());
  seen = next.change(A, { title: 'Another day' }, seen).changed_at;
  assert.deepEqual(photosIn(next), []);
  assert.throws(() => next.change(A, { content }, seen), refusedAt('photo'));
  assert.throws(() => next.addPhoto(Buffer.from('no')), refusedAt('photo'));
});

test('erasing a board leaves a photo that another one can undo to', async (t) => {
  const { store } = await withBoard(t);
  const { id } = store.addPhoto(photo('both'));
  const content = textOf(picture(1, id));
  let seen = store.read(A)?.changed_at ?? 0;
  seen = store.change(A, { content }, seen).changed_at;
  store.add(B, { title: 'Trips', content });
  seen = store.change(A, { content: textOf() }, seen).changed_at;
  store.remove(B);
  store.erase(B);
  assert.deepEqual(photosIn(store), [id]);
  store.change(A, { content }, seen);
  store.remove(A);
  store.erase(A);
  assert.deepEqual(photosIn(store), []);
});

/** From here on the Keychain answers only after `go`. It was asked at `asked`. */
function slowly(chain: ReturnType<typeof boards>['chain']) {
  const { promise, resolve: go } = Promise.withResolvers<void>();
  const { promise: asked, resolve: ask } = Promise.withResolvers<void>();
  const { encryptStringAsync: seal, decryptStringAsync: open } = chain.keychain;
  chain.keychain.encryptStringAsync = async (text) => {
    ask();
    await promise;
    return seal(text);
  };
  chain.keychain.decryptStringAsync = async (sealed) => {
    ask();
    await promise;
    return open(sealed);
  };
  return { go, asked };
}
/** Asked for while the app was open, and answered when it is locked. */
async function lockedMeanwhile<T>(
  chain: ReturnType<typeof boards>['chain'],
  run: (ask: () => void) => Promise<T>
): Promise<T> {
  let isOpen = true;
  const { go, asked } = slowly(chain);
  const answer = run(() => {
    if (!isOpen) throw new Error('locked');
  });
  await asked;
  isOpen = false;
  go();
  return answer;
}
const LOCKED = { message: 'locked' };

test('a lock during the wait for the Keychain stops the first board', async (t) => {
  const { root, chain, start } = boards(t);
  const vision = start();
  await assert.rejects(
    lockedMeanwhile(chain, (ask) => vision.storeToWrite(ask)),
    LOCKED
  );
  assert.equal(vision.store, null);
  assert.deepEqual(Object.keys(snapshot(root)), []);
  vision.close();
  // After a restart there is still nothing, and the first board can be made.
  const again = start();
  assert.deepEqual(await again.state(), { is: 'ready' });
  assert.equal(again.store, null);
  const store = await again.storeToWrite(yes);
  store.add(A, { title: 'My year', content: textOf() });
  again.close();
  assert.equal((await reopened(start())).read(A)?.title, 'My year');
  assert.equal(readdirSync(join(root, 'places')).length, 1);
});

test('a lock during the wait for the Keychain leaves the key files alone', async (t) => {
  const { root, chain, start, vision } = await withBoard(t);
  vision.close();
  const second = join(placeIn(root), 'copies', 'mac.key');
  rmSync(second);
  const before = snapshot(root);
  const next = start();
  const state = await lockedMeanwhile(chain, (ask) => next.state(ask));
  assert.equal(state.is, 'unchecked');
  assert.equal(next.store, null);
  assert.deepEqual(snapshot(root), before);
  // Asked again after the unlock, it opens them and repairs the key.
  await reopened(next);
  assert.equal(existsSync(second), true);
});

test('a lock between the two key files reads no second one', async (t) => {
  const { chain, start, vision } = await withBoard(t);
  vision.close();
  const open = chain.keychain.decryptStringAsync;
  let count = 0;
  let isOpen = true;
  chain.keychain.decryptStringAsync = async (sealed) => {
    count += 1;
    isOpen = false;
    return open(sealed);
  };
  const next = start();
  const state = await next.state(() => {
    if (!isOpen) throw new Error('locked');
  });
  assert.equal(state.is, 'unchecked');
  assert.equal(count, 1);
});

/** Asks and saves for 50 pages, one after the other. */
async function askOften(vision: Vision): Promise<WeakRef<Ask>[]> {
  const all: WeakRef<Ask>[] = [];
  for (let n = 0; n < 50; n += 1) {
    const ask = () => assert.ok(n >= 0);
    all.push(new WeakRef(ask));
    await vision.state(ask);
    await vision.storeToWrite(ask);
  }
  return all;
}
/** Once the boards are open, nobody who asked is kept in memory. */
async function forgetsWhoAsked(vision: Vision) {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const all = await askOften(vision);
  await new Promise((resolve) => setImmediate(resolve));
  collect();
  // The engine itself may still hold the last one.
  assert.ok(all.filter((one) => one.deref()).length <= 1);
}
test('whoever asked is not remembered once the boards are open', async (t) => {
  const { vision } = await withBoard(t);
  await forgetsWhoAsked(vision);
});

test('a lock during the first check of the app touches no file', async (t) => {
  const { root, start, vision } = await withBoard(t);
  vision.close();
  const current = join(root, 'current');
  rmSync(current);
  const before = snapshot(root);
  const { promise, resolve } = Promise.withResolvers<null>();
  const next = start({ refused: () => promise });
  let isOpen = true;
  const ask = () => {
    if (!isOpen) throw new Error('locked');
  };
  const state = next.state(ask);
  isOpen = false;
  resolve(null);
  assert.equal((await state).is, 'unchecked');
  assert.deepEqual(snapshot(root), before);
  assert.equal(next.store, null);
  assert.equal((await reopened(next)).read(A)?.title, 'My year');
  assert.equal(existsSync(current), true);
});

test('a page that was loaded again still gets its answer', async (t) => {
  const { chain, start, vision } = await withBoard(t);
  vision.close();
  const next = start();
  const { go, asked } = slowly(chain);
  let isThere = true;
  const first = next.state(() => {
    if (!isThere) throw new Error('gone');
  });
  await asked;
  isThere = false;
  const second = next.state(yes);
  go();
  assert.deepEqual(await second, { is: 'ready' });
  assert.deepEqual(await first, { is: 'ready' });
});

test('a lock during the wait for the Keychain stops going back and starting anew', async (t) => {
  const { root, chain, start, nextDay, vision, store } = await withBoard(t);
  nextDay();
  store.change(A, { title: 'Second day' }, store.read(A)?.changed_at ?? 0);
  vision.close();
  const file = join(placeIn(root), 'mac.db');
  const bad = readFileSync(file);
  bad.fill(7, 0, 8192);
  writeFileSync(file, bad);
  const next = start();
  const state = await next.state();
  const [copy] = state.is === 'damaged' ? state.earlier : [];
  assert.ok(copy);
  // A repair of this one has to wait as well.
  rmSync(join(placeIn(root), 'copies', 'mac.key'));
  const before = snapshot(root);
  await assert.rejects(
    lockedMeanwhile(chain, (ask) => next.goBack(copy, ask)),
    LOCKED
  );
  await assert.rejects(
    lockedMeanwhile(chain, (ask) => next.startNew(ask)),
    LOCKED
  );
  assert.deepEqual(snapshot(root), before);
  assert.equal((await next.state()).is, 'damaged');
});

test('key files of a later app are not written over', async (t) => {
  const { root, start, vision, store } = await withBoard(t);
  const second = join(placeIn(root), 'copies', 'mac.key');
  const later = 'Tuturuuu This Mac key 2\nof another form';
  writeFileSync(second, later);
  vision.close();
  const next = start();
  assert.equal((await reopened(next)).read(A)?.title, 'My year');
  assert.equal(readFileSync(second, 'utf8'), later);
  setMeta((next.store ?? store).db, 'format', 2);
  next.close();
  // With a file of a later app, a damaged one stays as it is as well.
  writeFileSync(second, 'nonsense');
  const before = snapshot(root);
  assert.equal((await start().state()).is, 'too-new');
  assert.deepEqual(snapshot(root), before);
});

test('a search finds words with and without their signs', async (t) => {
  const { store } = await withBoard(t);
  store.add(B, {
    title: 'Đà Lạt',
    content: textOf(goal(5, { title: 'Học bơi' })),
  });
  const found = (typed: string) => store.find(typed).map(({ id }) => id);
  assert.deepEqual(found('da lat hoc'), [B]);
  assert.deepEqual(found('BƠI'), [B]);
  assert.deepEqual(found('goal'), [A]);
  assert.deepEqual(found('nothing'), []);
});

test('a damaged file offers its last good copy and is moved aside', async (t) => {
  const { root, start, nextDay, vision, store, warnings } = await withBoard(t);
  nextDay();
  store.change(A, { title: 'Second day' }, store.read(A)?.changed_at ?? 0);
  vision.close();
  assert.deepEqual(warnings, []);
  const file = join(placeIn(root), 'mac.db');
  const bad = readFileSync(file);
  bad.fill(7, 0, 8192);
  writeFileSync(file, bad);
  const next = start();
  const state = await next.state();
  assert.ok(state.is === 'damaged');
  assert.equal(state.earlier.length, 1);
  const [copy] = state.earlier;
  assert.equal(copy?.entries, 1);
  await assert.rejects(next.storeToWrite(yes));
  await assert.rejects(next.goBack({ from: 'copy', number: 999 }, yes));
  assert.ok(copy);
  assert.deepEqual(await next.goBack(copy, yes), { is: 'ready' });
  assert.equal(next.store?.read(A)?.title, 'My year');
  assert.deepEqual(
    readFileSync(join(placeIn(root), 'aside', '00000002', 'mac.db')),
    bad
  );
  // Only a damaged file goes back.
  await assert.rejects(next.goBack(copy, yes));
  await assert.rejects(next.startNew(yes));
});

test('a file of a later app stays untouched, byte for byte', async (t) => {
  const { root, start, vision, store } = await withBoard(t);
  setMeta(store.db, 'format', 2);
  vision.close();
  const before = snapshot(root);
  const next = start();
  assert.deepEqual(await next.state(), {
    is: 'too-new',
    earlier: [],
    mayStartNew: false,
  });
  await assert.rejects(next.storeToWrite(yes));
  await assert.rejects(next.startNew(yes));
  next.close();
  assert.deepEqual(snapshot(root), before);
});

test('without its key nothing is lost, and empty boards may take the place', async (t) => {
  const { root, start, vision } = await withBoard(t);
  vision.close();
  const place = placeIn(root);
  const before = readFileSync(join(place, 'mac.db'));
  for (const key of [join(place, 'mac.key'), join(place, 'copies', 'mac.key')])
    writeFileSync(key, 'no key');
  const next = start();
  const state = await next.state();
  assert.ok(state.is === 'key-damaged' && state.mayStartNew);
  assert.deepEqual(await next.startNew(yes), { is: 'ready' });
  await forgetsWhoAsked(next);
  const store = await next.storeToWrite(yes);
  assert.deepEqual(store.boards(), []);
  assert.deepEqual(readFileSync(join(place, 'mac.db')), before);
});

test('a run of the app that may not open the planner opens no boards', async (t) => {
  const { root, start } = boards(t);
  const vision = start({ refused: async () => 'signature' });
  assert.deepEqual(await vision.state(), { is: 'closed' });
  await assert.rejects(vision.storeToWrite(yes));
  assert.equal(existsSync(root), false);
});

test('only a few copies stay, because photos make them large', async (t) => {
  const { root, nextDay, store } = await withBoard(t);
  for (let day = 0; day < 20; day++) {
    nextDay();
    store.change(A, { title: `${day}` }, store.read(A)?.changed_at ?? 0);
  }
  const copies = readdirSync(join(placeIn(root), 'copies'));
  const of = (kind: string) => copies.filter((name) => name.includes(kind));
  assert.equal(of('daily').length, 3);
  assert.equal(of('weekly').length, 1);
});
