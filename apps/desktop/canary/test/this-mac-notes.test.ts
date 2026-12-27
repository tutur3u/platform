import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LookFile } from '../src/main/theme/look-file.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Notes } from '../src/main/this-mac/notes.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, task } from './this-mac-help.ts';

async function aHome(t: test.TestContext) {
  const mac = await aMac(t);
  const now = () => mac.clock.now;
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now,
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  await thisMac.situation();
  const notes = () => new Notes(thisMac, () => now().getTime());
  const add = async (name: string) => {
    const store = await thisMac.storeToWrite();
    return store.add('task', task(store.lists()[0]?.id ?? '', name));
  };
  return { ...mac, add, notes, thisMac };
}
const COUNTS = {
  added: 3,
  trash: 1,
  here: 0,
  copied: 2,
  broughtBack: 0,
  moved: 0,
  inTrash: 0,
};

test('the first lines, and what stays closed for good', async (t) => {
  const { add, notes } = await aHome(t);
  const home = notes();
  assert.deepEqual(home.current(false), { is: 'first' });
  assert.deepEqual(home.current(true), { is: 'stays' });
  await add('Rice');
  assert.deepEqual(home.current(false), { is: 'here' });
  home.close(false);
  assert.equal(home.current(false), null);
  assert.deepEqual(home.current(true), { is: 'stays' });
  home.close(true);
  // After a restart too.
  assert.equal(notes().current(false), null);
  assert.equal(notes().current(true), null);
});

test('one line at a time, the most urgent first', async (t) => {
  const { add, notes } = await aHome(t);
  await add('Rice');
  const home = notes();
  home.copyFailed();
  home.imported(COUNTS);
  assert.deepEqual(home.current(false), {
    is: 'imported',
    added: 3,
    copied: 2,
    broughtBack: 0,
    trash: 1,
  });
  home.close(false);
  assert.deepEqual(home.current(false), { is: 'copy-failed' });
  home.close(false);
  assert.deepEqual(home.current(false), { is: 'here' });
});

test('the reminder to export: when, for what, and how it ends', async (t) => {
  const { add, nextDay, notes, thisMac } = await aHome(t);
  await add('Rice');
  const home = notes();
  home.close(false);
  nextDay(30);
  assert.equal(home.current(false), null);
  nextDay(1);
  assert.deepEqual(home.current(false), { is: 'never' });
  home.exported();
  assert.equal(home.current(false), null);
  // Nothing has changed since the export, so there is nothing to remind of.
  nextDay(40);
  assert.equal(home.current(false), null);
  await add('Salt');
  assert.deepEqual(home.current(false), { is: 'old', days: 40 });
  let told = 0;
  home.onReminds = () => {
    told += 1;
  };
  home.close(false);
  assert.equal(home.current(false), null);
  assert.equal(home.reminds, false);
  assert.equal(notes().reminds, false);
  assert.equal(told, 1);
  home.reminds = true;
  assert.deepEqual(home.current(false), { is: 'old', days: 40 });
  assert.equal(thisMac.setting('remind'), 'on');
});

test('a clock that was wrong once does not end the reminder', async (t) => {
  const { add, clock, nextDay, notes } = await aHome(t);
  await add('Rice');
  const home = notes();
  home.close(false);
  const today = clock.now;
  nextDay(4000);
  home.exported();
  clock.now = today;
  assert.equal(home.current(false), null);
  nextDay(31);
  await add('Salt');
  assert.deepEqual(home.current(false), { is: 'old', days: 31 });
});

test('closing the sign-in banner survives a restart before the first write and leaves other notices alone', async (t) => {
  const { thisMac, add, clock } = await aHome(t);
  const folder = mkdtempSync(join(tmpdir(), 'home-look-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'look.json');
  const restart = () => {
    const file = new LookFile(path);
    return new Notes(thisMac, () => clock.now.getTime(), {
      dismissed: () => file.look.signInDismissed === true,
      dismiss: () => file.dismissSignIn(),
    });
  };
  const home = restart();
  assert.deepEqual(home.current(false), { is: 'first' });
  home.close(false);
  assert.equal(home.current(false), null);
  new LookFile(path).change({ mode: 'dark' });
  const again = restart();
  assert.deepEqual(again.current(true), { is: 'stays' });
  assert.equal(again.current(false), null);
  await add('Rice');
  assert.deepEqual(restart().current(false), { is: 'here' });
});
