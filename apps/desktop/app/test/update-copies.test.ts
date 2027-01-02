import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { clearCopies } from '../src/main/update-core/copies.ts';

const placeOf = (path: string) => {
  const { dev, ino } = lstatSync(path, { bigint: true });
  return `${dev}:${ino}`;
};

/** An app that runs, and what its updates have left. */
function setUp(t: TestContext) {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'copies-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const root = join(top, 'dev');
  const live = join(top, 'Test.app');
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(live);
  /** One update to `build`. `isRunning`: it brought the app that runs. */
  const update = (
    build: number,
    { isProven = true, isRunning = false, name = '' } = {}
  ) => {
    const hash = String(build).padStart(40, '0');
    const folder = join(root, name || `stage-${hash}`);
    const data = join(folder, 'data');
    mkdirSync(join(data, 'deep'), { recursive: true, mode: 0o700 });
    writeFileSync(join(data, 'deep/notes'), `before ${build}`);
    writeFileSync(join(data, 'work'), 'mine');
    mkdirSync(join(folder, 'Test.app'));
    const sha256 = 'd'.repeat(64);
    const write = (file: string, value: unknown) =>
      writeFileSync(join(folder, file), JSON.stringify(value), { mode: 0o600 });
    write('attempted', {
      ...{ v: 1, before: String(build - 1), after: String(build), sha256 },
      ...{ oldHash: 'a'.repeat(40), newHash: hash },
      original: placeOf(join(folder, 'Test.app')),
      // An app that is long gone had a number that no folder has now.
      candidate: isRunning ? placeOf(live) : '1:99999999999999',
      ...{ data: '1:99999999999998', kept: placeOf(data) },
    });
    if (isProven) write('installed.json', { build: String(build), sha256 });
    return { folder, data };
  };
  const isWhole = (data: string) =>
    readFileSync(join(data, 'work'), 'utf8') === 'mine' &&
    existsSync(join(data, 'deep/notes'));
  return { top, root, live, update, isWhole };
}

test('only the newest copy stays, and each of an update that was taken back', async (t) => {
  const { root, live, update, isWhole } = setUp(t);
  const old = [update(101), update(102)];
  const failed = update(103, { isProven: false });
  const last = update(104, { isRunning: true });
  assert.equal(await clearCopies(root, live), 2);
  for (const { folder } of old)
    assert.deepEqual(readdirSync(folder).sort(), [
      'Test.app',
      'attempted',
      'installed.json',
    ]);
  assert.ok(isWhole(failed.data));
  assert.ok(isWhole(last.data));
  assert.equal(await clearCopies(root, live), 0);
  assert.ok(isWhole(last.data));
});

test('nothing goes before the update that runs has proven itself', async (t) => {
  const { root, live, update, isWhole } = setUp(t);
  const old = update(101);
  const last = update(102, { isRunning: true, isProven: false });
  assert.equal(await clearCopies(root, live), 0);
  assert.ok(isWhole(old.data) && isWhole(last.data));
});

test('an app that was installed by hand deletes nothing', async (t) => {
  const { root, live, update, isWhole } = setUp(t);
  const all = [update(101), update(102)];
  assert.equal(await clearCopies(root, live), 0);
  assert.ok(all.every(({ data }) => isWhole(data)));
});

test('without the newest copy in its place, the older ones stay', async (t) => {
  const { root, live, update, isWhole } = setUp(t);
  const old = update(101);
  const last = update(102, { isRunning: true });
  renameSync(last.data, `${last.data}.moved`);
  assert.equal(await clearCopies(root, live), 0);
  assert.ok(isWhole(old.data));
});

test('folders of somebody else stay, also with a name like ours', async (t) => {
  const { top, root, live, update, isWhole } = setUp(t);
  update(110, { isRunning: true });
  const foreign = [
    update(101, { name: `stage-${'1'.repeat(40)}-copy` }).data,
    update(102, { name: `stage-${'2'.repeat(39)}` }).data,
    update(103, { name: 'backup' }).data,
  ];
  // By hand, in the place of a copy of ours.
  const replaced = update(104).data;
  renameSync(replaced, join(top, 'moved'));
  mkdirSync(join(replaced, 'deep'), { recursive: true });
  writeFileSync(join(replaced, 'work'), 'mine');
  writeFileSync(join(replaced, 'deep/notes'), 'by hand');
  // In a slot of ours, but beside the copy.
  const beside = join(update(105).folder, 'data 2');
  mkdirSync(join(beside, 'deep'), { recursive: true });
  writeFileSync(join(beside, 'work'), 'mine');
  writeFileSync(join(beside, 'deep/notes'), 'by hand');
  // With the name that a copy has while it goes.
  const named = update(106);
  const going = join(named.folder, 'data.going');
  mkdirSync(join(going, 'deep'), { recursive: true });
  writeFileSync(join(going, 'work'), 'mine');
  writeFileSync(join(going, 'deep/notes'), 'by hand');
  assert.equal(await clearCopies(root, live), 1);
  for (const data of [...foreign, replaced, join(top, 'moved'), beside, going])
    assert.ok(isWhole(data), data);
  assert.ok(isWhole(named.data));
});

test('a link is neither followed nor deleted', async (t) => {
  const { top, root, live, update, isWhole } = setUp(t);
  update(110, { isRunning: true });
  // The copy itself was moved away, and a link leads to it.
  const copy = update(101).data;
  const elsewhere = join(top, 'elsewhere');
  renameSync(copy, elsewhere);
  symlinkSync(elsewhere, copy);
  // The same with the whole folder of an update.
  const slot = update(102).folder;
  const moved = join(top, 'moved');
  renameSync(slot, moved);
  symlinkSync(moved, slot);
  // And a link inside of a copy that does go.
  const inside = update(103).data;
  symlinkSync(elsewhere, join(inside, 'link'));
  assert.equal(await clearCopies(root, live), 1);
  assert.ok(isWhole(elsewhere) && isWhole(join(moved, 'data')));
  assert.ok(lstatSync(copy).isSymbolicLink());
  assert.ok(lstatSync(slot).isSymbolicLink());
  assert.equal(existsSync(inside), false);
});

test('a stop in the middle leaves no half copy, and the next start goes on', async (t) => {
  const { root, live, update, isWhole } = setUp(t);
  const [first, second] = [update(101), update(102)];
  const last = update(103, { isRunning: true });
  const stops = async (path: string) => {
    await rm(join(path, 'work'));
    throw new Error('the disk went away');
  };
  assert.equal(await clearCopies(root, live, stops), 0);
  for (const { data, folder } of [first, second]) {
    assert.equal(existsSync(data), false);
    assert.deepEqual(readdirSync(join(folder, 'data.going')), ['deep']);
  }
  assert.ok(isWhole(last.data));
  assert.equal(await clearCopies(root, live), 2);
  for (const { folder } of [first, second])
    assert.equal(existsSync(join(folder, 'data.going')), false);
  assert.ok(isWhole(last.data));
});
