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
      request = handle({
        request: () => ({
          url: () =>
            'https://example.invalid/tasks/chunk.js?key=private#fragment',
        }),
        abort: async () => events.push('abort'),
      });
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
        assert.match(error.errors[1].message, /drain timed out after 20 ms/);
        assert.match(error.message, /Open requests: \/tasks\/chunk\.js\./);
        assert.doesNotMatch(
          error.message,
          /key=|private|fragment|example\.invalid/
        );
        assert.match(error.message, /later product error may be missing/);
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

test('a healthy response can finish 3.4 seconds into the drain', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { context, draining, events } = fixture();
  const check = withRoutedContext(
    context,
    async () => {
      await draining.promise;
      await new Promise((resolve) => setTimeout(resolve, 3_400));
      events.push('fulfilled');
    },
    async () => {}
  );
  await draining.promise;
  t.mock.timers.tick(3_400);
  await check;
  assert.deepEqual(events, ['offline', 'drain', 'fulfilled', 'close']);
});

test(
  'a context that stops responding cannot block teardown',
  { timeout: 2_000 },
  async () => {
    const { context } = fixture();
    context.close = () => new Promise(() => {});
    await assert.rejects(
      withRoutedContext(
        context,
        async () => {},
        async () => {},
        20_000,
        20
      ),
      /context close timed out after 20 ms/
    );
  }
);

test('the default drain reports every unfinished path at 20 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { context, draining } = fixture();
  const originalRoute = context.route;
  context.route = async (pattern, handle) => {
    await originalRoute(pattern, handle);
    void handle({
      request: () => ({
        url: () => 'https://example.invalid/tasks/second?a=secret',
      }),
    });
  };
  const check = withRoutedContext(
    context,
    async (_, signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
    },
    async () => {}
  );
  await draining.promise;
  t.mock.timers.tick(20_000);
  await assert.rejects(check, (error) => {
    assert.match(error.message, /drain timed out after 20000 ms/);
    assert.match(error.message, /\/tasks\/chunk\.js, \/tasks\/second/);
    assert.doesNotMatch(error.message, /secret|private/);
    assert.match(error.message, /later product error may be missing/);
    return true;
  });
});
