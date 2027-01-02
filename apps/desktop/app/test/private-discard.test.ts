import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { NAME } from '../src/main/private-update/policy.ts';
import {
  discardLeft,
  isPutOff,
  isUnderWay,
} from '../src/main/private-update/recover.ts';

const options = { skip: process.platform !== 'darwin' };
const place = (path: string) => {
  const { dev, ino } = statSync(path, { bigint: true });
  return `${dev}:${ino}`;
};
const DIGEST = 'b'.repeat(64);

/** The last app in place, and in the slot the new one that was not taken. */
function left(t: TestContext) {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'private-discard-'));
  t.after(() => rmSync(top, { force: true, recursive: true }));
  const root = join(top, 'Updates');
  const live = join(top, NAME);
  const slot = (hash: string) => {
    const folder = join(root, `stage-${hash.repeat(40)}`);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  };
  const folder = slot('e');
  const copy = join(folder, NAME);
  const outside = join(top, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'kept'), 'of somebody else');
  for (const app of [live, copy]) {
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(join(app, 'Contents/file'), app);
    symlinkSync(outside, join(app, 'Contents/link'));
  }
  const attempted = join(folder, 'attempted');
  const record = {
    ...{ v: 1, before: '99', after: '101' },
    ...{ oldHash: 'c'.repeat(40), newHash: 'e'.repeat(40), sha256: DIGEST },
    ...{ original: place(live), candidate: place(copy) },
  };
  const write = (path: string, value: unknown) =>
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  write(attempted, record);
  return { attempted, copy, folder, live, outside, record, root, slot, write };
}
type Left = ReturnType<typeof left>;

test(
  'a new app that was not taken is deleted, and its slot stays used',
  options,
  async (t) => {
    const { attempted, copy, folder, live, outside, record, root, write } =
      left(t);
    write(join(folder, 'manifest.json'), {});
    // The disk has another number since the Mac started again.
    write(attempted, {
      ...record,
      original: record.original.replace(/^\d+/, '1'),
      candidate: record.candidate.replace(/^\d+/, '1'),
    });
    await discardLeft(root, live);
    assert.equal(existsSync(copy), false);
    assert.equal(existsSync(attempted), true);
    assert.equal(existsSync(join(folder, 'manifest.json')), true);
    assert.equal(readFileSync(join(live, 'Contents/file'), 'utf8'), live);
    assert.equal(
      readFileSync(join(outside, 'kept'), 'utf8'),
      'of somebody else'
    );
    // The next start has nothing to do.
    await discardLeft(root, live);
  }
);

/** Each one leaves both apps as they are. */
const kept: Record<string, (from: Left) => void> = {
  'the last app after a good update': ({ copy, folder, live, write }) => {
    renameSync(live, `${live}.other`);
    renameSync(copy, live);
    renameSync(`${live}.other`, copy);
    write(join(folder, 'installed.json'), { build: '101', sha256: DIGEST });
  },
  'the last app while nobody confirmed the new one': ({ copy, live }) => {
    renameSync(live, `${live}.other`);
    renameSync(copy, live);
    renameSync(`${live}.other`, copy);
  },
  'a copy that nobody tried yet': ({ attempted }) => rmSync(attempted),
  'a copy whose record is damaged': ({ attempted, write }) =>
    write(attempted, { v: 1 }),
  'a copy beside a damaged record': ({ slot, write }) =>
    write(join(slot('d'), 'attempted'), { v: 1 }),
  'a copy beside an app that somebody else put there': ({ live }) => {
    renameSync(live, `${live}.other`);
    mkdirSync(live);
  },
  'another app in the slot': ({ copy }) => {
    renameSync(copy, `${copy}.other`);
    mkdirSync(copy);
  },
  'a build that is confirmed': ({ folder, write }) =>
    write(join(folder, 'installed.json'), { build: '101', sha256: DIGEST }),
};
for (const [name, change] of Object.entries(kept))
  test(`it stays: ${name}`, options, async (t) => {
    const from = left(t);
    t.mock.method(console, 'warn', () => {});
    change(from);
    await discardLeft(from.root, from.live);
    assert.equal(existsSync(from.live), true);
    assert.equal(existsSync(from.copy), true);
  });

test('it stays while a helper still works on the slot', options, async (t) => {
  const { copy, folder, live, root } = left(t);
  const said = t.mock.method(console, 'warn', () => {});
  const helper = spawn(
    '/usr/bin/ruby',
    [
      '-e',
      'f = File.open(ARGV[0], File::RDWR | File::CREAT, 0600); f.flock(File::LOCK_EX); puts 1; STDOUT.flush; STDIN.read',
      join(folder, 'lock'),
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] }
  );
  t.after(() => helper.kill());
  await once(helper.stdout, 'data');
  await discardLeft(root, live);
  assert.equal(existsSync(copy), true);
  assert.equal(said.mock.callCount(), 1);
  // An app that somebody opens now makes way, but only during the exchange.
  assert.equal(isUnderWay(root), false);
  writeFileSync(join(folder, 'working'), '1', { mode: 0o600 });
  assert.equal(isUnderWay(root), true);
  helper.stdin.end();
  await once(helper, 'exit');
  // One that was killed left the word, and keeps no app from opening.
  assert.equal(isUnderWay(root), false);
  await discardLeft(root, live);
  assert.equal(existsSync(copy), false);
});

test('each exchange that came to nothing waits longer, a day at most', (t) => {
  const { folder, write } = left(t);
  const path = join(folder, 'deferred.json');
  const at = 1_000_000;
  const minutes = (count: number, after: number) => {
    write(path, { count, at });
    return isPutOff(folder, at + after * 60_000);
  };
  assert.equal(isPutOff(folder), false);
  assert.deepEqual([minutes(1, 14), minutes(1, 15)], [true, false]);
  assert.deepEqual([minutes(3, 59), minutes(3, 60)], [true, false]);
  assert.deepEqual([minutes(40, 1439), minutes(40, 1440)], [true, false]);
  // A clock that was set back, or a damaged file, holds nothing.
  assert.equal(minutes(1, -1), false);
  write(path, []);
  assert.equal(isPutOff(folder, at), false);
});
