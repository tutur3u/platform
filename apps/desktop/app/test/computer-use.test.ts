import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computerUse, session, unlock } from '../src/main/labs/computer-use.ts';
import { setLocked } from '../src/main/lock/state.ts';

function fixture(t: test.TestContext) {
  const exits = Promise.withResolvers<void>();
  const calls: string[] = [];
  const driver = {
    async verify() {
      calls.push('verify');
    },
    unlock() {
      calls.push('unlock');
      return () => {
        calls.push('stop');
      };
    },
    openUntilExit() {
      calls.push('open');
      return exits.promise;
    },
    blocked: () => false,
    changed() {},
    failed() {
      calls.push('failed');
    },
  };
  const computer = session(driver);
  t.after(() => {
    computer.close();
    setLocked(false);
    exits.resolve();
  });
  return { computer, driver, calls, exits };
}

test('no helper pin means no experiment even in packaged Canary', () => {
  assert.equal(
    computerUse({
      bundle: 'com.tuturuuu.desktop.canary',
      packaged: true,
      plain: true,
      appData: '',
      refused: async () => null,
      blocked: () => false,
      changed() {},
      failed() {},
    }),
    null
  );
});

test('only the native start after opt-in can open the helper', async (t) => {
  const { computer, driver, calls, exits } = fixture(t);
  assert.deepEqual(computer.items('en'), []);
  await computer.start();
  computer.turn(true);
  assert.deepEqual(calls, []);
  const task = computer.start();
  await computer.start();
  assert.deepEqual(calls, ['verify', 'unlock', 'open']);
  driver.blocked = () => true;
  computer.stop();
  computer.stop();
  driver.blocked = () => false;
  await computer.start();
  exits.resolve();
  await task;
  assert.deepEqual(calls, ['verify', 'unlock', 'open', 'stop']);
});

for (const how of ['lock', 'off', 'stop', 'quit']) {
  for (const pending of [true, false]) {
    test(`${how} revokes while ${pending ? 'checking' : 'running'}`, async (t) => {
      const { computer, calls, exits } = fixture(t);
      computer.turn(true);
      const task = computer.start();
      if (!pending) await Promise.resolve();
      if (how === 'lock') {
        setLocked(true);
        setLocked(false);
      } else if (how === 'off') {
        computer.turn(false);
        computer.turn(true);
      } else if (how === 'quit') computer.close();
      else computer.stop();
      exits.resolve();
      await task;
      assert.deepEqual(
        calls,
        pending ? ['verify'] : ['verify', 'unlock', 'open', 'stop']
      );
    });
  }
}

test('failed verification cannot leave a marker', async (t) => {
  const { computer, driver, calls } = fixture(t);
  driver.verify = async () => {
    throw new Error('signature');
  };
  computer.turn(true);
  await computer.start();
  assert.deepEqual(calls, ['failed']);
});

test('private marker is revoked and never follows links or replaces a live session', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'driver-'));
  t.after(() => rmSync(root, { recursive: true }));
  const marker = join(root, 'unlocked');
  const stop = unlock(root);
  assert.equal(readFileSync(marker, 'utf8'), String(process.pid));
  assert.equal(statSync(marker).mode & 0o777, 0o600);
  assert.throws(() => unlock(root));
  stop();
  assert.equal(existsSync(marker), false);
  const other = join(root, 'other');
  writeFileSync(other, 'untouched');
  symlinkSync(other, marker);
  assert.throws(() => unlock(root));
  assert.equal(readFileSync(other, 'utf8'), 'untouched');
});

test('updates wait for verification and the helper to exit even after Stop', async (t) => {
  const { computer, exits } = fixture(t);
  assert.equal(computer.blocksUpdate, false);
  computer.turn(true);
  const started = computer.start();
  assert.equal(computer.blocksUpdate, true);
  await Promise.resolve();
  computer.stop();
  assert.equal(computer.blocksUpdate, true);
  exits.resolve();
  await started;
  assert.equal(computer.blocksUpdate, false);
});
