import assert from 'node:assert/strict';
import test from 'node:test';
import { lockTable } from '../src/main/lock/table.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';

const page = { project: null, isCurrent: () => true };
const clicked = { wasClicked: () => true, page };
const notClicked = { wasClicked: () => false, page };
const failed = { ok: false, why: 'failed' };
const notAllowed = { ok: false, why: 'not-allowed' };
const fine = { ok: true, value: null };

function aLock(on: boolean) {
  const asked: unknown[] = [];
  const state = { locked: false };
  const settings = { on, after: 5, offered: true, damaged: true };
  const table = lockTable(() => ({
    settings,
    hasTouchId: true,
    lockNow() {
      asked.push('now');
      state.locked = true;
    },
    turn: async (to) => void asked.push(to),
    after: async (to) => void asked.push(to),
  }));
  return { asked, state, calls: createOwnCalls([table], () => !state.locked) };
}

test('the settings read the choice, and no more than that', async () => {
  const { calls } = aLock(true);
  assert.deepEqual(await calls('appLock', null, notClicked), {
    ok: true,
    value: { on: true, after: 5, hasTouchId: true },
  });
  const none = createOwnCalls([lockTable(() => null)], () => true);
  assert.deepEqual(await none('appLock', null, notClicked), fine);
  assert.deepEqual(await none('changeAppLock', { on: true }, clicked), failed);
  assert.deepEqual(await none('lockNow', null, clicked), failed);
});

test('a change goes the way of the menu, one thing after one click', async () => {
  const { calls, asked } = aLock(true);
  const change = (value: unknown, asking = clicked) =>
    calls('changeAppLock', value, asking);
  assert.deepEqual(await change({ on: false }, notClicked), failed);
  for (const value of [
    ...[null, undefined, true, 'on', [], {}, [true]],
    ...[{ on: 1 }, { on: 'true' }, { on: false, after: 15 }],
    ...[
      { after: 1441 },
      { after: 1.5 },
      { after: '15' },
      { after: -1 },
      { after: Number.NaN },
    ],
    ...[{ offered: false }, { damaged: true }, { on: false, offered: true }],
  ])
    assert.deepEqual(await change(value), notAllowed, JSON.stringify(value));
  // What is chosen already asks nobody.
  assert.deepEqual(await change({ on: true }), fine);
  assert.deepEqual(await change({ after: 5 }), fine);
  assert.deepEqual(asked, []);
  assert.deepEqual(await change({ on: false }), fine);
  assert.deepEqual(await change({ after: 0 }), fine);
  assert.deepEqual(await change({ after: 60 }), fine);
  for (const typed of [2, 95, 1440])
    assert.deepEqual(await change({ after: typed }), fine);
  assert.deepEqual(asked, [false, 0, 60, 2, 95, 1440]);
});

test('while the lock is off there is no time to choose', async () => {
  const { calls, asked } = aLock(false);
  const time = await calls('changeAppLock', { after: 15 }, clicked);
  assert.deepEqual(time, failed);
  assert.deepEqual(await calls('lockNow', null, clicked), failed);
  assert.deepEqual(asked, []);
  assert.deepEqual(await calls('changeAppLock', { on: true }, clicked), fine);
  assert.deepEqual(asked, [true]);
});

test('only one question is open, and a locked app answers nothing', async () => {
  let done = () => {};
  const asked: unknown[] = [];
  const table = lockTable(() => ({
    settings: { on: true, after: 5 },
    hasTouchId: false,
    lockNow() {},
    turn: (to) => {
      asked.push(to);
      return new Promise((resolve) => {
        done = resolve;
      });
    },
    after: async (to) => void asked.push(to),
  }));
  const calls = createOwnCalls([table], () => true);
  const first = calls('changeAppLock', { on: false }, clicked);
  const second = await calls('changeAppLock', { after: 60 }, clicked);
  assert.deepEqual(second, failed);
  done();
  assert.deepEqual(await first, fine);
  assert.deepEqual(asked, [false]);

  const { calls: more, asked: now } = aLock(true);
  assert.deepEqual(await more('lockNow', null, notClicked), failed);
  assert.deepEqual(await more('lockNow', null, clicked), {
    ok: false,
    why: 'unknown',
  });
  assert.deepEqual(now, ['now']);
  assert.deepEqual(await more('appLock', null, clicked), failed);
  assert.deepEqual(await more('changeAppLock', { on: false }, clicked), failed);
  assert.deepEqual(now, ['now']);
});
