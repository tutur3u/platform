import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { TriedUpdates } from '../src/main/tried-updates.ts';
import {
  createUpdateNotice,
  isNewer,
  readRelease,
} from '../src/main/update-notice.ts';
import { temporary } from './this-mac-help.ts';

const OUT = '2026-12-25T01:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const file = (version: string): string =>
  JSON.stringify({
    currentRelease: version,
    releases: [{ version, updateTo: { version, pub_date: OUT } }],
  });

/** The notice of version 0.1.7, some hours after the newer one came out. */
function notice(
  text: string | Error,
  hours = 1,
  hasWindow = true,
  tried: string[] = []
) {
  const state = { told: 0, hours, hasWindow };
  const made = createUpdateNotice({
    version: '0.1.7',
    load: async () => {
      if (text instanceof Error) throw text;
      return text;
    },
    tried: {
      add: (version) => void tried.push(version),
      times: (version) => tried.filter((one) => one === version).length,
    },
    now: () => Date.parse(OUT) + state.hours * HOUR,
    tell() {
      if (state.hasWindow) state.told += 1;
      return state.hasWindow;
    },
  });
  return { ...made, state };
}

test('versions are compared as numbers', () => {
  for (const [one, other] of [
    ['0.1.10', '0.1.9'],
    ['0.2.0', '0.1.99'],
    ['1.0.0', '0.9.9'],
  ] as const) {
    assert.equal(isNewer(one, other), true);
    assert.equal(isNewer(other, one), false);
    assert.equal(isNewer(one, one), false);
  }
  for (const odd of ['', 'v0.2.0', '0.2', '0.2.0-x', '0.2.0.1'])
    assert.equal(isNewer(odd, '0.1.0'), false);
});

test('the notice reads the file of the updater and nothing else', () => {
  assert.deepEqual(readRelease(file('0.1.8')), {
    version: '0.1.8',
    published: Date.parse(OUT),
  });
  for (const odd of [
    '',
    'null',
    '[]',
    '{}',
    '<html>',
    '{"currentRelease":"0.1.8","releases":[]}',
    file('0.1.8').replace(OUT, 'soon'),
    `${file('0.1.8')}${' '.repeat(70_000)}`,
  ])
    assert.equal(readRelease(odd), null, odd.slice(0, 40));
});

test('the updater has a day to do its work without a word', async () => {
  const { check, state } = notice(file('0.1.8'), 23);
  await check();
  await check();
  assert.equal(state.told, 0);
  state.hours = 24;
  await check();
  await check();
  assert.equal(state.told, 1);
});

test('an app opened days later has time for its download first', async () => {
  const { check, state } = notice(file('0.1.8'), 100);
  await check();
  assert.equal(state.told, 0);
  await check();
  assert.equal(state.told, 1);
});

test('a version that never gets installed leads to the download page', async () => {
  const tried: string[] = [];
  // Each start downloads it, and the next one is still the old version.
  for (const told of [0, 0, 1, 1]) {
    const { check, downloaded, state } = notice(file('0.1.8'), 1, true, tried);
    await check();
    assert.equal(state.told, told);
    downloaded();
    // From here on, this start offers to restart instead.
    state.hasWindow = false;
    await check();
    assert.equal(state.told, told);
  }
  // Once it is installed, nothing is newer.
  const { check, state } = notice(file('0.1.7'), 1, true, ['0.1.7', '0.1.7']);
  await check();
  assert.equal(state.told, 0);
});

test('downloaded versions are remembered in a file', (t) => {
  const path = join(temporary(t), 'updates');
  assert.equal(new TriedUpdates(path).times('0.1.8'), 0);
  new TriedUpdates(path).add('0.1.8');
  new TriedUpdates(path).add('0.1.8');
  assert.equal(new TriedUpdates(path).times('0.1.8'), 2);
  assert.equal(new TriedUpdates(path).times('0.1.80'), 0);
  // Without its folder nothing is known, and nothing breaks.
  const nowhere = new TriedUpdates(join(path, 'no', 'folder'));
  nowhere.add('0.1.8');
  assert.equal(nowhere.times('0.1.8'), 0);
});

test('the updater may look only for a newer version', async () => {
  for (const [text, isNew] of [
    [file('0.1.8'), true],
    [file('0.1.7'), false],
    [file('0.1.6'), false],
    [file('0.0.8'), false],
    ['<html>', false],
    [new Error('offline'), false],
  ] as const)
    assert.equal(await notice(text).check(), isNew, String(text));
});

test('a fault of the updater counts only if there is a newer version', async () => {
  const waiting = notice(file('0.1.8'));
  const checked = waiting.check();
  // The updater may be faster than the file.
  waiting.failed();
  await checked;
  waiting.failed();
  assert.equal(waiting.state.told, 1);

  for (const text of [file('0.1.7'), file('0.1.6'), '', new Error('offline')]) {
    const { check, failed, state } = notice(text, 100);
    await check();
    failed();
    assert.equal(state.told, 0);
  }
});

test('a fault before the version came out says nothing about it', async () => {
  const { check, failed, state } = notice(file('0.1.8'));
  failed();
  await check();
  assert.equal(state.told, 0);
});

test('without a window the notice waits for the next check', async () => {
  const { check, state } = notice(file('0.1.8'), 30, false);
  await check();
  await check();
  assert.equal(state.told, 0);
  state.hasWindow = true;
  await check();
  assert.equal(state.told, 1);
});
