import assert from 'node:assert/strict';
import {
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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
  renameSync(path, join(home, 'note'));
  symlinkSync(join(home, 'note'), path);
  assert.equal(good(), false);

  // A link in the place of Lumen's folder is not Lumen's.
  renameSync(from, join(home, 'other'));
  symlinkSync(join(home, 'other'), from);
  assert.equal(findLumen(home), null);
});
