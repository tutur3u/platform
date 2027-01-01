import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import {
  AGAIN_MS,
  LOOK_MS,
  STANDS_MS,
  tellUpdate,
  UpdatedOnce,
  type Word,
} from '../src/main/news/updated.ts';
import type { Build } from '../src/shared/news/entries.ts';
import { temporary } from './this-mac-help.ts';

const builds = (version: string, number: number): readonly Build[] => [
  { version, number, at: '2027-01-01T06:00:00Z', changes: [] },
];
const fileOf = (t: TestContext) => join(temporary(t), 'updated.json');
/** One start of the app. Says what it told of. */
function starts(
  file: string,
  version: string,
  { number = 1, isNewcomer = false } = {}
): string | null {
  const app = new UpdatedOnce(file, version, builds(version, number));
  if (!app.isUpdate(isNewcomer)) return null;
  app.note();
  return app.version;
}

test('every way up is told of once, also over versions that were left out', (t) => {
  const file = fileOf(t);
  // It comes from a version that didn't note itself.
  assert.equal(starts(file, '1.1.1'), '1.1.1');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(starts(file, '1.1.1'), null);
  assert.equal(starts(file, '1.1.9'), '1.1.9');
  assert.equal(starts(file, '1.1.10'), '1.1.10');
  assert.equal(starts(file, '2.0.0'), '2.0.0');
  assert.equal(starts(file, '2.0.0'), null);
});

test('two builds of one version are told apart by their number', (t) => {
  const file = fileOf(t);
  starts(file, '1.1.2', { number: 1044 });
  assert.equal(starts(file, '1.1.2', { number: 1045 }), '1.1.2');
  assert.equal(starts(file, '1.1.2', { number: 1045 }), null);
});

test('a Nightly is named as people read it', (t) => {
  assert.match(
    starts(fileOf(t), '1.1.27010102') ?? '',
    /^\d+\.\d+\.\d+\.270101\.0002$/u
  );
});

test('a first installation is no update, and neither is its next start', (t) => {
  const file = fileOf(t);
  assert.equal(starts(file, '1.1.1', { isNewcomer: true }), null);
  // Nobody had chosen how to start yet.
  assert.equal(starts(file, '1.1.1', { isNewcomer: true }), null);
  assert.equal(starts(file, '1.1.1'), null);
  assert.equal(starts(file, '1.1.2'), '1.1.2');
});

test('a way back says nothing, and neither does the same version after it', (t) => {
  const file = fileOf(t);
  starts(file, '1.1.2', { number: 7 });
  assert.equal(starts(file, '1.1.1', { number: 6 }), null);
  assert.equal(starts(file, '1.1.2', { number: 6 }), null);
  assert.equal(starts(file, '1.1.2', { number: 7 }), null);
  assert.equal(starts(file, '1.1.2', { number: 8 }), '1.1.2');
});

test('a damaged file says nothing once, and then counts again', (t) => {
  const file = fileOf(t);
  for (const odd of [
    '',
    'null',
    '[]',
    '{"highest":"1.1.1"}',
    '{"highest":[]}',
  ]) {
    writeFileSync(file, odd);
    assert.equal(starts(file, '1.1.1'), null, odd);
    assert.equal(starts(file, '1.1.2'), '1.1.2', odd);
  }
});

test('a folder that can not be written is tried again', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const folder = join(temporary(t), 'later');
  const file = join(folder, 'updated.json');
  const app = new UpdatedOnce(file, '1.1.2', builds('1.1.2', 2));
  app.note();
  // Told in this run, and nothing says so on the disk yet.
  assert.equal(app.isUpdate(false), false);
  assert.equal(warn.mock.callCount(), 1);
  mkdirSync(folder);
  app.save();
  assert.match(readFileSync(file, 'utf8'), /highest/);
  rmSync(file);
  app.save();
  assert.equal(existsSync(file), false);
});

/** An update that a window tells of, and what the test makes of it. */
function teller(t: TestContext, file = fileOf(t)) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const at = {
    ...{ isSeen: true, isProven: true, hasRoom: true },
    is: 'coming' as Word['is'],
  };
  const told: string[] = [];
  let asked = 0;
  let moved = () => {};
  const host = {
    isSeen: () => at.isSeen,
    isProven: async () => {
      asked += 1;
      return at.isProven;
    },
    tell(version: string, moves: () => void) {
      if (!at.hasRoom) return null;
      told.push(version);
      at.is = 'coming';
      moved = moves;
      return {
        get is() {
          return at.is;
        },
      };
    },
  };
  const app = new UpdatedOnce(file, '1.1.2', builds('1.1.2', 2));
  return {
    ...{ app, at, file, host, told },
    asked: () => asked,
    isNoted: () => existsSync(file),
    becomes(is: Word['is']) {
      at.is = is;
      moved();
    },
    async pass(ms: number) {
      for (let past = 0; past < ms; past += LOOK_MS) {
        t.mock.timers.tick(LOOK_MS);
        await turn();
      }
    },
  };
}

test('it waits until somebody has seen the app for a moment', async (t) => {
  const { app, asked, at, becomes, host, isNoted, pass, told } = teller(t);
  at.isSeen = false;
  tellUpdate(app, false, host);
  await pass(60_000);
  at.isSeen = true;
  await pass(STANDS_MS - 1_000);
  // Covered or locked again: it begins anew.
  at.isSeen = false;
  await pass(1_000);
  at.isSeen = true;
  await pass(STANDS_MS - 1_000);
  assert.deepEqual(told, []);
  at.hasRoom = false;
  await pass(AGAIN_MS);
  // Without room it asks seldom, because each time the app is checked.
  assert.equal(asked(), 1);
  at.hasRoom = true;
  await pass(1_000);
  assert.deepEqual(told, ['1.1.2']);
  assert.equal(isNoted(), false);
  becomes('shown');
  assert.equal(isNoted(), true);
  await pass(60_000);
  assert.equal(told.length, 1);
});

test('a version that may still go back says nothing until it is proven', async (t) => {
  const { app, at, becomes, host, isNoted, pass, told } = teller(t);
  at.isProven = false;
  tellUpdate(app, false, host);
  await pass(5 * AGAIN_MS);
  assert.deepEqual([told, isNoted()], [[], false]);
  at.isProven = true;
  await pass(AGAIN_MS);
  becomes('shown');
  assert.deepEqual([told, isNoted()], [['1.1.2'], true]);
});

test('a notice that never showed counts as not told, now and after a restart', async (t) => {
  const { app, at, becomes, file, host, isNoted, pass, told } = teller(t);
  const close = tellUpdate(app, false, host);
  await pass(STANDS_MS);
  assert.equal(told.length, 1);
  becomes('gone');
  await pass(AGAIN_MS - 1_000);
  assert.equal(told.length, 1);
  await pass(1_000);
  assert.equal(told.length, 2);
  // Under a lock it is there, and nobody has seen it.
  at.isSeen = false;
  becomes('shown');
  await pass(AGAIN_MS);
  assert.equal(isNoted(), false);
  close();
  becomes('shown');
  at.isSeen = true;
  await pass(AGAIN_MS);
  assert.equal(isNoted(), false);
  assert.equal(starts(file, '1.1.2', { number: 2 }), '1.1.2');
});

test('the X counts at once, and a window that is closed tells nothing', async (t) => {
  const { app, at, becomes, host, isNoted, pass, told } = teller(t);
  const close = tellUpdate(app, false, host);
  close();
  await pass(AGAIN_MS);
  assert.equal(told.length, 0);
  tellUpdate(app, false, host);
  await pass(STANDS_MS);
  at.isSeen = false;
  becomes('answered');
  assert.equal(isNoted(), true);
  at.isSeen = true;
  tellUpdate(app, false, host);
  await pass(AGAIN_MS);
  assert.equal(told.length, 1);
});
