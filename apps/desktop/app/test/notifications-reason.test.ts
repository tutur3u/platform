import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { flush, makeHarness } from './notifications-harness.ts';

type Harness = ReturnType<typeof makeHarness>;

async function signedIn() {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 1);
  return h;
}

test('signed out is said also without a window', async () => {
  const h = await signedIn();
  h.now.hasNoWindow = true;
  assert.equal(h.store.reason(), 'unsure');
  h.settle(null);
  assert.equal(h.store.reason(), 'signed-out');
  assert.deepEqual(await h.call('state'), {
    ok: true,
    value: {
      canRead: false,
      reason: 'signed-out',
      workspaces: [],
      activeWsId: null,
      initial: null,
    },
  });
  h.now.isOffline = true;
  assert.equal(h.store.reason(), 'offline');
  h.now.isLocked = true;
  assert.equal(h.store.reason(), 'locked');
});

test('the page gets only the id, the name and the kind of a workspace', async () => {
  const h = await signedIn();
  const plain = h.now.workspaces;
  assert.ok(plain.length > 1);
  const at = 'https://example.com/storage/v1/object/public/avatars/a.webp';
  h.now.workspaces = plain.map((one) => ({ ...one, pictureAt: at }));
  const answer = await h.call('state');
  assert.ok(answer.ok);
  const { workspaces } = answer.value as { workspaces: unknown };
  assert.deepEqual(workspaces, plain);
  assert.doesNotMatch(JSON.stringify(answer), /pictureAt|avatars/);
});

test('signed out is never said before the sign-in has been read', () => {
  const h = makeHarness();
  assert.equal(h.store.reason(), 'unsure');
  h.settle(undefined);
  assert.equal(h.store.reason(), 'unsure');
});

function warnings(t: TestContext): unknown[][] {
  const told: unknown[][] = [];
  t.mock.method(console, 'warn', (...words: unknown[]) => {
    told.push(words);
  });
  return told;
}

const ASKS = {
  load: { filter: 'unread', refresh: true },
  markAllRead: { wsId: null },
};
const STOPS: Record<string, (h: Harness) => void> = {
  'a closed window': (h) => {
    h.now.hasNoWindow = true;
    h.store.syncAvailability();
  },
  'another person': (h) => {
    h.now.handler = null;
    h.settle('user-b');
  },
  'a sign-out': (h) => h.settle(null),
};

for (const [name, value] of Object.entries(ASKS)) {
  test(`${name} that a switch has ended is no failure in the log`, async (t) => {
    const told = warnings(t);
    for (const [why, stop] of Object.entries(STOPS)) {
      const h = await signedIn();
      let fail = (_error: Error) => {};
      h.now.handler = () =>
        new Promise((_answer, reject) => {
          fail = reject;
        });
      const before = h.asked.length;
      const answer = h.call(name, value);
      await flush();
      assert.equal(h.asked.length, before + 1, why);
      stop(h);
      fail(new Error('No longer wanted'));
      assert.deepEqual(await answer, { ok: false, why: 'not-allowed' }, why);
      assert.deepEqual(told, [], why);
    }
  });

  test(`${name} that really fails is still in the log, without its reason`, async (t) => {
    const told = warnings(t);
    const h = await signedIn();
    h.now.handler = () => Promise.reject(new Error('SECRET'));
    const answer = await h.call(name, value);
    assert.deepEqual(answer, { ok: false, why: 'failed' });
    assert.deepEqual(told, [['[pages] A call failed']]);
  });
}
