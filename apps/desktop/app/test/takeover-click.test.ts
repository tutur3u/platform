import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { findHandover, findLumen } from '../src/main/takeover/find.ts';
import {
  aHome,
  aLumen,
  aNote,
  answerIn,
  aTakeover,
  ID,
  NOW,
  onAMac,
} from './takeover-help.ts';

test(
  'a click in Lumen brings the data after one question',
  onAMac,
  async (t) => {
    const home = aHome(t);
    const from = aLumen(home);
    const result = aNote(home);
    const { takeover, run, asked, folder } = aTakeover(home, {}, 10_000);
    assert.equal(takeover.isExpected, true);
    // It opens this app first and quits then.
    const note = join(from, 'lumen.pid');
    writeFileSync(note, JSON.stringify({ pid: process.pid }));
    setTimeout(() => rmSync(note), 400);
    assert.equal(await run(), null);
    assert.equal(asked.length, 1);
    assert.match(asked[0]?.detail ?? '', /is not encrypted in Tuturuuu/);
    assert.doesNotMatch(asked[0]?.detail ?? '', /Quit Lumen/);
    // Lumen hears of it only when the copy has opened.
    assert.equal(existsSync(result), false);
    takeover.opened();
    const { at } = answerIn(join(folder, 'data/copied.json'));
    assert.deepEqual(answerIn(result), {
      form: 1,
      id: ID,
      state: 'copied',
      records: 3,
      at: new Date(at).toISOString(),
    });
    assert.equal(takeover.isExpected, false);
  }
);

test('a second click finds the copy that is here', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, run, folder, orders } = aTakeover(home);
  await run();
  takeover.opened();
  const { at } = answerIn(join(folder, 'data/copied.json'));
  // The app was deleted and is new again, and its data stayed.
  const id = 'a1b2c3d4-0000-4000-8000-000000000002';
  const result = aNote(home, { id });
  const next = aTakeover(home);
  assert.equal(await next.run(), null);
  assert.match(next.asked[0]?.message ?? '', /is already here/);
  assert.deepEqual(answerIn(result), {
    form: 1,
    id,
    state: 'copied',
    records: 3,
    at: new Date(at).toISOString(),
  });
  assert.equal(orders.length + next.orders.length, 1);
  // Data that began here is not a copy, whatever the note says.
  rmSync(join(folder, 'data/copied.json'));
  const other = aNote(home, { id: `${id}9` });
  const last = aTakeover(home);
  assert.equal(await last.run(), null);
  assert.equal(answerIn(other).state, 'failed');
});

test('Lumen hears when nothing was copied', onAMac, async (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const result = aNote(home);
  writeFileSync(join(from, 'lumen.pid'), JSON.stringify({ pid: process.pid }));
  const { run } = aTakeover(home);
  assert.equal(await run(), 'open');
  assert.equal(answerIn(result).state, 'failed');
  rmSync(join(from, 'lumen.pid'));

  rmSync(result);
  const cancel = new AbortController();
  cancel.abort();
  const { run: other, asked } = aTakeover(home);
  assert.equal(await other(cancel.signal), 'cancelled');
  // Lumen was closed, so nobody is asked either.
  assert.equal(asked.length, 0);
  rmSync(result, { force: true });

  // The copy is there, but the engine does not open it.
  const third = aTakeover(home);
  assert.equal(await third.run(), null);
  aTakeover(home).takeover.recover();
  assert.equal(answerIn(result).state, 'failed');
});

test('a no after the click in Lumen copies nothing', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const result = aNote(home);
  const { takeover, run, answer, orders, folder } = aTakeover(home);
  answer.button = 0;
  assert.equal(await run(), null);
  assert.equal(orders.length, 0);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(answerIn(result).state, 'failed');
  // Nobody asks again by itself, and another click counts.
  assert.equal(takeover.isExpected, false);
  assert.equal(await takeover.offer(false), false);
  aNote(home, { id: 'a1b2c3d4-0000-4000-8000-000000000003' });
  answer.button = 1;
  assert.equal(await run(), null);
  assert.equal(takeover.isPlaced, true);
});

test('after a while the person begins again in Lumen', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const made = new Date(NOW - 16 * 60_000).toISOString();
  const result = aNote(home, { made });
  const { takeover, run, asked, orders } = aTakeover(home);
  assert.equal(takeover.isExpected, true);
  assert.equal(await run(), null);
  assert.match(asked[0]?.message ?? '', /begin again in Lumen/);
  assert.equal(orders.length, 0);
  assert.equal(answerIn(result).state, 'failed');
  // It says so once.
  assert.equal(takeover.isExpected, false);
});

test('the note chooses no folder', onAMac, (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const good = () => findHandover(home, NOW) !== null;
  aNote(home);
  assert.equal(good(), true);
  for (const wrong of [
    { data: home },
    { data: '/' },
    { data: 7 },
    { form: 2 },
    { id: '../../x' },
    { made: new Date(NOW + 16 * 60_000).toISOString() },
    { made: 'soon' },
  ]) {
    aNote(home, wrong);
    assert.equal(good(), false, JSON.stringify(wrong));
  }
  aNote(home, { more: 'x'.repeat(5_000) });
  assert.equal(good(), false);
  const path = join(aNote(home), '../from-lumen.json');
  rmSync(path);
  mkdirSync(path);
  assert.equal(good(), false);
  rmdirSync(path);
  aNote(home);
  assert.equal(good(), true);
  renameSync(path, join(home, 'note'));
  symlinkSync(join(home, 'note'), path);
  assert.equal(good(), false);

  // A link in the place of Lumen's folder is not Lumen's.
  renameSync(from, join(home, 'other'));
  symlinkSync(join(home, 'other'), from);
  assert.equal(findLumen(home), null);
});

/** Does something to the note right after the first look at it. */
function afterTheLook(t: test.TestContext, note: string, act: () => void) {
  const { lstatSync, fstatSync } = fs;
  let isDone = false;
  const then = <T>(info: T): T => {
    if (isDone) return info;
    // First, as the act itself may look at the note.
    isDone = true;
    act();
    return info;
  };
  t.mock.method(fs, 'lstatSync', (path: string, options?: object) => {
    const info = lstatSync(path, options);
    return path === note ? then(info) : info;
  });
  t.mock.method(fs, 'fstatSync', (file: number) => then(fstatSync(file)));
  syncBuiltinESMExports();
  return () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.equal(isDone, true);
  };
}

const OTHER = 'a1b2c3d4-0000-4000-8000-000000000004';
for (const kind of ['file', 'link'] as const)
  test(`another ${kind} in the note's place is not read`, onAMac, (t) => {
    const home = aHome(t);
    aLumen(home);
    const note = join(aNote(home, { id: OTHER }), '../from-lumen.json');
    const other = join(home, 'other');
    renameSync(note, other);
    aNote(home);
    const end = afterTheLook(t, note, () => {
      rmSync(note);
      if (kind === 'link') symlinkSync(other, note);
      else renameSync(other, note);
    });
    const found = findHandover(home, NOW);
    end();
    assert.equal(found?.id, ID);
  });

test('a note that grows while it is read does not count', onAMac, (t) => {
  const home = aHome(t);
  aLumen(home);
  const note = join(aNote(home), '../from-lumen.json');
  const end = afterTheLook(t, note, () =>
    appendFileSync(note, ' '.repeat(5_000))
  );
  const found = findHandover(home, NOW);
  end();
  assert.equal(found, null);
});

test('a pipe in the place of the note keeps nobody waiting', onAMac, (t) => {
  const home = aHome(t);
  aLumen(home);
  const note = join(aNote(home), '../from-lumen.json');
  rmSync(note);
  assert.equal(spawnSync('/usr/bin/mkfifo', [note]).status, 0);
  // In a process of its own, which can be ended if it waits.
  const { href } = new URL('../src/main/takeover/find.ts', import.meta.url);
  const look = `const [, find, home, now] = process.argv;
    const { findHandover } = await import(find);
    console.log(findHandover(home, Number(now)));`;
  const { stdout, status } = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', look, href, home, String(NOW)],
    { encoding: 'utf8', timeout: 20_000 }
  );
  assert.deepEqual([status, stdout.trim()], [0, 'null']);
});

test('every note that was opened is closed again', onAMac, (t) => {
  const home = aHome(t);
  aLumen(home);
  const { openSync, closeSync } = fs;
  const open = new Set<number>();
  let count = 0;
  t.mock.method(fs, 'openSync', (path: string, flags: number) => {
    const file = openSync(path, flags);
    open.add(file);
    count += 1;
    return file;
  });
  t.mock.method(fs, 'closeSync', (file: number) => {
    closeSync(file);
    open.delete(file);
  });
  syncBuiltinESMExports();
  aNote(home);
  assert.equal(findHandover(home, NOW)?.id, ID);
  aNote(home, { more: 'x'.repeat(5_000) });
  assert.equal(findHandover(home, NOW), null);
  const note = join(aNote(home), '../from-lumen.json');
  writeFileSync(note, 'no note');
  assert.equal(findHandover(home, NOW), null);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal(count, 3);
  assert.equal(open.size, 0);
});
