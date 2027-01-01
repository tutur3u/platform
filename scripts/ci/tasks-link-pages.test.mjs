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

test(
  'a stalled body is cancelled and the context closes after the drain deadline',
  { timeout: 2_000 },
  async () => {
    const { context, events } = fixture();
    const failure = new Error('page assertion');
    const body = new ReadableStream();
    await assert.rejects(
      withRoutedContext(
        context,
        async (_, signal) => {
          const reader = body.getReader();
          signal.addEventListener('abort', () => {
            events.push('cancel');
            void reader.cancel();
          });
          await reader.read();
        },
        async () => {
          throw failure;
        },
        20
      ),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.equal(error.errors[0], failure);
        assert.match(error.errors[1].message, /drain timed out/);
        return true;
      }
    );
    assert.deepEqual(events, ['offline', 'drain', 'cancel', 'close']);
  }
);

test('a page failure stays first when draining and closing also fail', async () => {
  const { context } = fixture();
  const page = new Error('page assertion');
  const drain = new Error('unroute failed');
  const close = new Error('close failed');
  context.unrouteAll = async () => {
    throw drain;
  };
  context.close = async () => {
    throw close;
  };
  await assert.rejects(
    withRoutedContext(
      context,
      async () => {},
      async () => {
        throw page;
      }
    ),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [page, drain, close]);
      return true;
    }
  );
});

test('a cleanup failure alone still fails a successful page check', async () => {
  const { context } = fixture();
  const close = new Error('close failed');
  context.close = async () => {
    throw close;
  };
  await assert.rejects(
    withRoutedContext(
      context,
      async () => {},
      async () => {}
    ),
    close
  );
});
