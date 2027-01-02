import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  createUpdateNotice,
  isNewer,
  readRelease,
} from '../src/main/update-notice.ts';
import { MissedFile } from '../src/main/updates/missed-file.ts';
import { temporary } from './this-mac-help.ts';

const OUT = '2026-12-25T01:00:00.000Z';
const file = (version: string): string =>
  JSON.stringify({
    currentRelease: version,
    releases: [{ version, updateTo: { version, pub_date: OUT } }],
  });

/** The notice of version 0.1.7. */
function notice(text: string | Error, hasWindow = true, isMissed = false) {
  const state = { told: 0, taken: 0, hasWindow };
  const made = createUpdateNotice({
    version: '0.1.7',
    load: async () => {
      if (text instanceof Error) throw text;
      return text;
    },
    tell() {
      if (state.hasWindow) state.told += 1;
      return state.hasWindow;
    },
    withdraw: () => void (state.taken += 1),
    isMissed: () => isMissed,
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

test('a version that has been out for years is no fault of the updater', async () => {
  const old = file('0.1.8').replace(OUT, '2001-01-01T00:00:00.000Z');
  const { check, ready, state } = notice(old);
  for (let hour = 0; hour < 30; hour += 1) await check();
  ready();
  await check();
  assert.equal(state.told, 0);
});

test('only the second fault in a row counts, and only for a newer version', async () => {
  const { check, failed, state } = notice(file('0.1.8'));
  const checked = check();
  // The updater may be faster than the file.
  failed();
  await checked;
  assert.equal(state.told, 0);
  await check();
  failed();
  failed();
  assert.equal(state.told, 1);

  for (const text of [file('0.1.7'), file('0.1.6'), '', new Error('offline')]) {
    const same = notice(text);
    for (let tries = 0; tries < 3; tries += 1) {
      await same.check();
      same.failed();
    }
    assert.equal(same.state.told, 0);
  }
});

test('a check that works in between begins the counting again', async () => {
  for (const works of ['worked', 'ready'] as const) {
    const made = notice(file('0.1.8'));
    await made.check();
    made.failed();
    made[works]();
    await made.check();
    made.failed();
    assert.equal(made.state.told, 0, works);
  }
});

test('an updater that tries no more is told of at once', async () => {
  const { check, failed, state } = notice(file('0.1.8'));
  // macOS updates nothing here, which is known before the file is.
  failed(true);
  assert.equal(state.told, 0);
  await check();
  assert.equal(state.told, 1);
});

test('a version that is ready takes the offer back', async () => {
  const { check, failed, ready, state } = notice(file('0.1.8'));
  await check();
  failed();
  failed();
  ready();
  assert.deepEqual([state.told, state.taken], [1, 1]);
});

test('a version that was ready before and never came is told of', async () => {
  const { check, ready, state } = notice(file('0.1.8'), true, true);
  await check();
  assert.equal(state.told, 0);
  ready();
  assert.equal(state.told, 1);
});

test('without a window the notice waits for the next check', async () => {
  const { check, failed, state } = notice(file('0.1.8'), false);
  await check();
  failed(true);
  assert.equal(state.told, 0);
  state.hasWindow = true;
  await check();
  assert.equal(state.told, 1);
});

test('two runs may end without the version that was ready, a third one tells', (t) => {
  const path = join(temporary(t), 'update-missed.json');
  const run = (version: string) => new MissedFile(path, version);
  for (const isMissed of [false, false, true, true]) {
    const file = run('0.1.7');
    // macOS may say it more than once in a run.
    assert.deepEqual([file.ready(), file.ready()], [isMissed, isMissed]);
  }
  // The new version came after all.
  assert.equal(run('0.1.8').ready(), false);
  for (const odd of ['', '[]', '{"version":"0.1.8","runs":"9"}']) {
    writeFileSync(path, odd);
    assert.equal(run('0.1.8').ready(), false, odd);
  }
});
