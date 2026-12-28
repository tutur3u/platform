import assert from 'node:assert/strict';
import test from 'node:test';
import { flush, makeHarness } from './notifications-harness.ts';

const FLAGS = ['isLocked', 'isOffline', 'isHere'] as const;

async function signedIn() {
  const h = makeHarness();
  h.settle('user-a');
  await flush();
  await flush();
  assert.equal(h.store.unread(), 1);
  let told = 0;
  h.store.onUnread(() => {
    told += 1;
  });
  return { ...h, told: () => told };
}

test('a lock the store has not heard of empties it at the next question', async () => {
  for (const flag of FLAGS) {
    const h = await signedIn();
    h.now[flag] = true;
    assert.equal(h.store.unread(), null, flag);

    // It was emptied, not only hidden: nothing is there when the flag is gone.
    h.now[flag] = false;
    assert.equal(h.store.unread(), null, flag);
    assert.equal(h.store.unreadByApp(), null, flag);
    assert.equal(h.store.initialPage(), null, flag);
  }
});

test('news of a lock empties the store at once, before anybody asks', async () => {
  for (const flag of FLAGS) {
    const h = await signedIn();
    h.now[flag] = true;
    h.store.syncAvailability();
    // Asked before any question to the store, because each one empties it too.
    assert.equal(h.told(), 1, flag);
    assert.equal(h.store.unread(), null, flag);
  }

  // A window that closes: no flag is set, only the news itself says so.
  const closing = await signedIn();
  closing.store.syncAvailability(true);
  assert.equal(closing.told(), 1);
  assert.equal(closing.store.unread(), null);
  assert.equal(closing.store.initialPage(), null);
});
