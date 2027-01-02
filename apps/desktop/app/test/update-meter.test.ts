import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  arrivedIn,
  watchArriving,
} from '../src/main/private-update/arriving.ts';
import { createMeter } from '../src/main/update-core/meter.ts';
import type { UpdateProgress } from '../src/shared/updates.ts';

function counted(total: number) {
  const told: number[] = [];
  const meter = createMeter(total, (now: UpdateProgress) => {
    assert.equal(now.total, total);
    told.push(now.done);
  });
  return { meter, told };
}

test('it only goes up, and is whole only once everything was checked', () => {
  const { meter, told } = counted(100);
  for (const bytes of [10, 5, 10, 99, 100, 5000]) meter.arrived(bytes);
  assert.deepEqual(told, [0, 10, 99]);
  meter.checked(60);
  assert.deepEqual(told, [0, 10, 99]);
  meter.checked(40);
  assert.deepEqual(told, [0, 10, 99, 100]);
  meter.checked(40);
  meter.finish();
  assert.deepEqual(told, [0, 10, 99, 100]);
});

test('a number that can not be true is not shown', () => {
  const { meter, told } = counted(100);
  for (const bytes of [-1, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
    meter.arrived(bytes);
    meter.checked(bytes);
  }
  assert.deepEqual(told, [0]);
  for (const total of [0, -5, Number.NaN]) {
    const empty = counted(total);
    empty.meter.arrived(1);
    empty.meter.checked(1);
    empty.meter.finish();
    assert.deepEqual(empty.told, []);
  }
});

test('an error while it is shown does not reach the update', (t) => {
  t.mock.method(console, 'warn', () => {});
  const meter = createMeter(2, () => {
    throw new Error('no page');
  });
  meter.arrived(1);
  meter.checked(2);
  meter.finish();
});

function rooms(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'arriving-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const packs = join(root, 'git/repo/objects/pack');
  mkdirSync(packs, { recursive: true });
  const dir = join(root, 'dir');
  mkdirSync(dir);
  const say = (place: string) => writeFileSync(join(dir, 'place'), place);
  const read = () => arrivedIn(dir, /arriving-[^/]+\/git$/);
  return { root, dir, packs, say, read, git: join(root, 'git') };
}

test('a piece counts while it is still coming', (t) => {
  const { packs, say, read, git } = rooms(t);
  assert.equal(read(), null);
  say(git);
  assert.equal(read(), 0);
  writeFileSync(join(packs, 'pack-1.pack'), 'x'.repeat(30));
  writeFileSync(join(packs, 'pack-1.idx'), 'x'.repeat(500));
  writeFileSync(join(packs, 'tmp_pack_ab'), 'x'.repeat(12));
  assert.equal(read(), 42);
  renameSync(join(packs, 'tmp_pack_ab'), join(packs, 'pack-2.pack'));
  assert.equal(read(), 42);
  rmSync(git, { recursive: true });
  assert.equal(read(), null);
});

test('it looks only where the reader of GitHub works', (t) => {
  const { root, dir, say, read, git } = rooms(t);
  say(git);
  assert.equal(arrivedIn(dir), null);
  for (const place of ['', '/', `${git}/..`, `${git}\n`, 'x'.repeat(200)]) {
    say(place);
    assert.equal(read(), null, place);
  }
  writeFileSync(join(root, 'elsewhere'), git);
  rmSync(join(dir, 'place'));
  symlinkSync(join(root, 'elsewhere'), join(dir, 'place'));
  assert.equal(read(), null);
});

test('it looks until it is ended, and an unknown amount changes nothing', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { meter, told } = counted(100);
  let now: number | null = null;
  const stop = watchArriving('/nowhere', meter, () => now);
  t.mock.timers.tick(500);
  now = 40;
  t.mock.timers.tick(500);
  now = null;
  t.mock.timers.tick(500);
  assert.deepEqual(told, [0, 40]);
  stop();
  now = 80;
  t.mock.timers.tick(5000);
  assert.deepEqual(told, [0, 40]);
});
