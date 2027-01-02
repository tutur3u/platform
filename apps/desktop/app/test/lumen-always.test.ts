import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { keepReady } from '../src/main/lumen/always.ts';
import type { LumenService } from '../src/main/lumen/service.ts';
import { set as setOffline } from '../src/main/offline/gate.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function aWindow(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const now = { opens: 0, told: 0, at: 0, works: true, isWanted: true };
  const service = {
    session: null as object | null,
    async open(isCurrent: () => boolean, background: boolean) {
      assert.equal(background, true);
      assert.equal(isCurrent(), true);
      now.opens += 1;
      if (now.works) service.session = {};
      return now.works;
    },
  };
  const stop = keepReady(
    service as unknown as LumenService,
    () => now.isWanted,
    () => void (now.told += 1),
    () => now.at
  );
  t.after(() => {
    stop();
    setLocked(false);
    setOffline(false);
  });
  const pass = async (ms: number) => {
    now.at += ms;
    t.mock.timers.tick(ms);
    await settle();
  };
  return { now, pass, service, stop };
}

test('the engine starts after the window, once', async (t) => {
  const { now, pass } = aWindow(t);
  await settle();
  assert.equal(now.opens, 0);
  await pass(1_000);
  assert.deepEqual([now.opens, now.told], [1, 1]);
  await pass(5_000);
  await pass(5_000);
  assert.equal(now.opens, 1);
});

test('it comes back after it ended, but not again and again', async (t) => {
  const { now, pass, service } = aWindow(t);
  await pass(1_000);
  for (let ended = 0; ended < 6; ended += 1) {
    service.session = null;
    await pass(5_000);
  }
  assert.equal(now.opens, 4);
});

test('a start that failed is tried again three times, and then a page has to ask', async (t) => {
  const { now, pass, service } = aWindow(t);
  now.works = false;
  await pass(1_000);
  await pass(5_000);
  assert.equal(now.opens, 1);
  await pass(5_000);
  assert.equal(now.opens, 2);
  await pass(60_000);
  assert.equal(now.opens, 3);
  await pass(5 * 60_000);
  assert.equal(now.opens, 4);
  for (let look = 0; look < 20; look += 1) await pass(5 * 60_000);
  assert.deepEqual([now.opens, now.told], [4, 0]);
  // A page started it meanwhile, so it is looked after again.
  now.works = true;
  service.session = {};
  await pass(5_000);
  service.session = null;
  await pass(5_000);
  assert.equal(now.opens, 5);
});

test('a fault that passes needs no page and no restart of the app', async (t) => {
  const { now, pass } = aWindow(t);
  now.works = false;
  await pass(1_000);
  now.works = true;
  await pass(5_000);
  await pass(5_000);
  assert.deepEqual([now.opens, now.told], [2, 1]);
});

test('nothing starts while locked, offline or without the window', async (t) => {
  const { now, pass, stop } = aWindow(t);
  setLocked(true);
  await pass(1_000);
  await pass(5_000);
  assert.equal(now.opens, 0);
  setOffline(true);
  setLocked(false);
  await pass(5_000);
  assert.equal(now.opens, 0);
  setOffline(false);
  now.isWanted = false;
  await pass(5_000);
  assert.equal(now.opens, 0);
  stop();
  now.isWanted = true;
  await pass(5_000);
  assert.equal(now.opens, 0);
});
