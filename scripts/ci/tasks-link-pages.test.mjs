import assert from 'node:assert/strict';
import test from 'node:test';
import { withRoutedContext } from '../../apps/tasks/cloudflare/link-pages.test-fixture.mjs';

function fixture() {
  const events = [];
  const draining = Promise.withResolvers();
  let request;
  const context = {
    async route(pattern, handle) {
      assert.equal(pattern, '**/*');
      request = handle({ abort: async () => events.push('abort') });
    },
    async setOffline(value) {
      assert.equal(value, true);
      events.push('offline');
    },
    async unrouteAll({ behavior }) {
      assert.equal(behavior, 'wait');
      events.push('drain');
      draining.resolve();
      await request;
    },
    async close() {
      events.push('close');
    },
  };
  return { context, draining, events };
}

test('a late request finishes before context and Worker shutdown even if the page fails', async () => {
  const { context, draining, events } = fixture();
  const failure = new Error('page assertion');
  await assert.rejects(
    withRoutedContext(
      context,
      async () => {
        await draining.promise;
        events.push('fulfilled');
      },
      async () => {
        throw failure;
      }
    ),
    failure
  );
  assert.deepEqual(events, ['offline', 'drain', 'fulfilled', 'close']);
});

test('a failed Worker fetch fails the check even when the page assertions pass', async () => {
  const { context, events } = fixture();
  const failure = new Error('fetch failed');
  await assert.rejects(
    withRoutedContext(
      context,
      async () => {
        throw failure;
      },
      async () => {}
    ),
    failure
  );
  assert.deepEqual(events, ['abort', 'offline', 'drain', 'close']);
});
