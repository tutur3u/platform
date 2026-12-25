import assert from 'node:assert/strict';
import test from 'node:test';
import { createRestart } from '../src/main/restart.ts';

const HOUR = 60 * 60 * 1000;

function restarting() {
  const state = { time: 0, asked: 0, yes: false, hasWindow: true };
  const calls: string[] = [];
  const made = createRestart({
    now: () => state.time,
    ask() {
      if (!state.hasWindow) return null;
      state.asked += 1;
      return Promise.resolve(state.yes);
    },
    quit: () => calls.push('quit'),
    install: () => calls.push('install'),
    reopen: () => calls.push('reopen'),
  });
  /** The last event before the app ends. True if it was held back. */
  const quits = (defaultPrevented = false): boolean => {
    let held = false;
    made.quits({
      defaultPrevented,
      preventDefault() {
        held = true;
      },
    });
    return held;
  };
  return { ...made, state, calls, quits };
}

test('without an update nobody is asked, and the app just quits', async () => {
  const { inFront, isReady, quits, state, calls } = restarting();
  await inFront();
  assert.equal(isReady(), false);
  assert.equal(state.asked, 0);
  assert.equal(quits(), false);
  assert.deepEqual(calls, []);
});

test('"Later" asks again after a day and leaves the app alone', async () => {
  const { inFront, ready, quits, state, calls } = restarting();
  ready();
  await inFront();
  await inFront();
  state.time = 24 * HOUR - 1;
  await inFront();
  assert.equal(state.asked, 1);
  state.time = 24 * HOUR;
  await inFront();
  assert.equal(state.asked, 2);
  // macOS installs it at this quit, without opening the app again.
  assert.equal(quits(), false);
  assert.deepEqual(calls, []);
});

test('without a window the question waits for the next time', async () => {
  const { inFront, ready, state } = restarting();
  ready();
  state.hasWindow = false;
  await inFront();
  state.hasWindow = true;
  await inFront();
  assert.equal(state.asked, 1);
});

test('"Restart Now" quits, and installs once everything has closed', async () => {
  const { inFront, ready, quits, state, calls } = restarting();
  ready();
  state.yes = true;
  await inFront();
  assert.deepEqual(calls, ['quit']);
  // Lumen holds the first one back until it has closed.
  assert.equal(quits(true), false);
  assert.deepEqual(calls, ['quit']);
  assert.equal(quits(), true);
  assert.deepEqual(calls, ['quit', 'install']);
  // The installer ends the app, and nothing holds that back.
  assert.equal(quits(), false);
  assert.deepEqual(calls, ['quit', 'install']);
});

test('whoever stays gets no restart at a later quit', () => {
  const { ready, restart, stayed, quits, calls } = restarting();
  ready();
  restart();
  stayed();
  assert.equal(quits(), false);
  restart();
  assert.equal(quits(), true);
  assert.deepEqual(calls, ['quit', 'quit', 'install']);
});

test('without an update the app opens again once nothing holds it', () => {
  const { restart, stayed, quits, calls } = restarting();
  restart();
  // Nothing has asked for it yet, as the person may still stay.
  assert.deepEqual(calls, ['quit']);
  stayed();
  assert.equal(quits(), false);
  assert.deepEqual(calls, ['quit']);

  restart();
  assert.equal(quits(true), false);
  assert.equal(quits(), false);
  assert.deepEqual(calls, ['quit', 'quit', 'reopen']);
});

test('an update that came in the meantime is installed instead', () => {
  const { restart, ready, quits, calls } = restarting();
  restart();
  ready();
  assert.equal(quits(), true);
  assert.deepEqual(calls, ['quit', 'install']);
});
