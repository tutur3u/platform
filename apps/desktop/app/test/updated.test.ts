import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  STANDS_MS,
  tellUpdate,
  UpdatedOnce,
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

test('a folder that can not be written tells it once in this run', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const app = new UpdatedOnce('/dev/null/updated.json', '1.1.1', []);
  // Nobody can say what ran before.
  assert.equal(app.isUpdate(false), false);
  assert.equal(warn.mock.callCount(), 1);
});

test('it waits until somebody has seen the app for a moment', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const file = fileOf(t);
  const app = new UpdatedOnce(file, '1.1.2', builds('1.1.2', 2));
  const at = { isSeen: false, hasRoom: false };
  const told: string[] = [];
  const host = {
    isSeen: () => at.isSeen,
    tell: (version: string) => at.hasRoom && told.push(version) > 0,
  };
  tellUpdate(app, false, host);
  t.mock.timers.tick(60_000);
  at.isSeen = true;
  t.mock.timers.tick(STANDS_MS - 1_000);
  // Covered or locked again: it begins anew.
  at.isSeen = false;
  t.mock.timers.tick(1_000);
  at.isSeen = true;
  t.mock.timers.tick(STANDS_MS - 1_000);
  at.hasRoom = true;
  // A version that ends before this has told nobody, and says so next time.
  assert.deepEqual(told, []);
  assert.equal(existsSync(file), false);
  at.hasRoom = false;
  t.mock.timers.tick(10_000);
  assert.equal(existsSync(file), false);
  at.hasRoom = true;
  t.mock.timers.tick(1_000);
  assert.deepEqual(told, ['1.1.2']);
  assert.match(readFileSync(file, 'utf8'), /highest/);
  t.mock.timers.tick(60_000);
  assert.equal(told.length, 1);
});

test('two windows tell it once, and a closed one not at all', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const app = new UpdatedOnce(fileOf(t), '1.1.2', builds('1.1.2', 2));
  const told: string[] = [];
  const host = (name: string) => ({
    isSeen: () => true,
    tell: () => told.push(name) > 0,
  });
  const close = tellUpdate(app, false, host('closed'));
  tellUpdate(app, false, host('first'));
  tellUpdate(app, false, host('second'));
  close();
  t.mock.timers.tick(STANDS_MS * 2);
  tellUpdate(app, false, host('later'));
  t.mock.timers.tick(STANDS_MS * 2);
  assert.deepEqual(told, ['first']);
});
