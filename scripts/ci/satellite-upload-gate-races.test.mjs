import assert from 'node:assert/strict';
import test from 'node:test';
import { assetUploadPlan } from './satellite-upload-gate-assets.mjs';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

// The upload gate's ordering under concurrency and its fence lifecycle: the
// version POST goes last and alone, a failed fence ends every write, and
// concurrent asset POSTs share one refence stamped from its start.
const cfUserAgent = expectedCfUserAgent();
const account = 'a'.repeat(32);
const worker = 'tuturuuu-finance';
const script = `/accounts/${account}/workers/scripts/${worker}`;
const uploads = `/accounts/${account}/workers/assets/upload`;
const versionId = '30000000-0000-4000-8000-000000000000';
const hashOf = (index) => index.toString(16).padStart(32, '0');
const hashes = (count) =>
  Array.from({ length: count }, (_, i) => hashOf(i + 1));
const manifestFor = (list) =>
  JSON.stringify({
    manifest: Object.fromEntries(
      list.map((hash, i) => [`/asset-${i}.js`, { hash, size: 10 }])
    ),
  });
const bulkJwt = ['e30', 'e30', 'sig'].join('.');
const list = hashes(2);

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const until = async (condition) => {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'the gate never reached the awaited step');
    await new Promise((r) => setImmediate(r));
  }
};

/**
 * One gated run. `hook(step, log)` runs inside each fence step and each
 * provider call and may hold it; a Response it returns answers the call.
 */
async function harness({
  session = { jwt: bulkJwt, buckets: [list] },
  hook,
  now,
  steps,
}) {
  const log = { forwarded: [], fences: [], auth: [] };
  const step = async (name) => {
    log.fences.push(name);
    await hook?.(name, log);
  };
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: (phase) => step(`reserve:${phase}`),
    verifyDeployment: () => step('verify'),
    revalidate: () => step('revalidate'),
    now,
    cloudflare: async (url, { method, headers }) => {
      const route = url.pathname.split('/').at(-1);
      log.forwarded.push(`${method} ${route}${url.search}`);
      log.auth.push(headers.get('authorization'));
      const answer = await hook?.(`provider:${route}`, log);
      if (answer) return answer;
      if (route === 'versions')
        return Response.json(
          { success: true, result: { id: versionId } },
          { status: 201 }
        );
      return Response.json({
        success: true,
        result:
          route === 'assets-upload-session' ? session : { jwt: 'COMPLETION' },
      });
    },
    execute: async (base, proxyToken) => {
      const send = async (route, { jwt, body = 'synthetic' } = {}) =>
        (
          await fetch(base + route, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${jwt ?? proxyToken}`,
              'user-agent': cfUserAgent,
            },
            body,
          })
        ).status;
      await steps({
        log,
        send,
        session: (body = manifestFor(list)) =>
          send(`${script}/assets-upload-session`, { body }),
        asset: () => send(`${uploads}?base64=true`, { jwt: bulkJwt }),
        version: () => send(`${script}/versions`),
      });
    },
  });
  return log;
}

test('the version POST is refused while an asset POST is with the provider', async () => {
  const held = deferred();
  const statuses = [];
  const log = await harness({
    hook: (name) => name === 'provider:upload' && held.promise,
    steps: async ({ log, session, asset, version }) => {
      statuses.push(await session());
      const pending = asset();
      await until(() => log.forwarded.length === 2);
      statuses.push(await version());
      held.resolve();
      statuses.push(await pending, await version());
    },
  });
  assert.deepEqual(statuses, [200, 409, 200, 201]);
  // The real token never rides an asset POST.
  assert.deepEqual(log.auth, [
    'Bearer synthetic-write-token',
    `Bearer ${bulkJwt}`,
    'Bearer synthetic-write-token',
  ]);
});

test('the version POST is refused while an asset POST is refencing', async () => {
  let clock = 0;
  const held = deferred();
  const statuses = [];
  await harness({
    now: () => clock,
    hook: (name, log) =>
      name === 'reserve:assets' &&
      log.fences.filter((f) => f === name).length === 2 &&
      held.promise,
    steps: async ({ log, session, asset, version }) => {
      statuses.push(await session());
      clock = 10_000;
      const pending = asset();
      await until(() => log.fences.length === 4);
      statuses.push(await version());
      held.resolve();
      statuses.push(await pending, await version());
    },
  });
  assert.deepEqual(statuses, [200, 409, 200, 201]);
});

test('the version POST is refused while a session is in its fence', async () => {
  const held = deferred();
  const statuses = [];
  const log = await harness({
    hook: (name) => name === 'revalidate' && held.promise,
    steps: async ({ log, session, version }) => {
      const pending = session();
      await until(() => log.fences.includes('revalidate'));
      statuses.push(await version());
      held.resolve();
      statuses.push(await pending, await version());
    },
  });
  assert.deepEqual(statuses, [409, 200, 201]);
  assert.deepEqual(log.forwarded, [
    'POST assets-upload-session',
    'POST versions',
  ]);
});

test('a failed fence ends every later write', async () => {
  let clock = 0;
  const statuses = [];
  const log = await harness({
    now: () => clock,
    hook: (name, log) => {
      // Only the refence fails; a later fence would pass.
      if (
        name === 'verify' &&
        log.fences.filter((f) => f === name).length === 2
      )
        throw new Error('pin or lease changed');
    },
    steps: async ({ session, asset, version }) => {
      statuses.push(await session());
      clock = 10_000;
      statuses.push(await asset());
      // Inside the reuse window of the last good fence, still refused.
      clock = 10_001;
      statuses.push(await asset(), await version());
    },
  });
  assert.deepEqual(statuses, [200, 409, 409, 409]);
  assert.deepEqual(log.forwarded, ['POST assets-upload-session']);
  // Nothing after the failure even starts a fence.
  assert.deepEqual(log.fences, [
    'reserve:assets',
    'verify',
    'revalidate',
    'reserve:assets',
    'verify',
  ]);
});

test('concurrent asset POSTs past the reuse window share one refence', async () => {
  let clock = 0;
  let reads = 0;
  const held = deferred();
  const log = await harness({
    now: () => {
      reads += 1;
      return clock;
    },
    hook: (name, log) =>
      name === 'reserve:assets' &&
      log.fences.filter((f) => f === name).length === 2 &&
      held.promise,
    steps: async ({ log, session, asset }) => {
      assert.equal(await session(), 200);
      clock = 10_000;
      const first = asset();
      await until(() => log.fences.length === 4);
      const seen = reads;
      const second = asset();
      // The second POST has read the clock: it is past its fence check.
      await until(() => reads > seen);
      held.resolve();
      assert.deepEqual(await Promise.all([first, second]), [200, 200]);
    },
  });
  assert.equal(log.fences.filter((f) => f === 'reserve:assets').length, 2);
});

test('a fence is stamped at its start, so a slow fence does not stretch reuse', async () => {
  let clock = 0;
  const statuses = [];
  const log = await harness({
    now: () => clock,
    hook: (name, log) => {
      // The session's fence takes 5 s.
      if (name === 'revalidate' && log.fences.length === 3) clock += 5_000;
    },
    steps: async ({ asset, session }) => {
      statuses.push(await session());
      clock = 9_999;
      statuses.push(await asset());
      clock = 10_000;
      statuses.push(await asset());
    },
  });
  assert.deepEqual(statuses, [200, 200, 200]);
  assert.equal(log.fences.filter((f) => f === 'reserve:assets').length, 2);
});

test('a malformed session manifest is refused before any fence or forward', async () => {
  const statuses = [];
  const log = await harness({
    steps: async ({ log, session }) => {
      statuses.push(await session('synthetic'));
      statuses.push(await session(JSON.stringify({ manifest: {} })));
      assert.deepEqual(log.fences, []);
      // A refused request is not a session: a good one still goes through.
      statuses.push(await session());
    },
  });
  assert.deepEqual(statuses, [409, 409, 200]);
  assert.deepEqual(log.forwarded, ['POST assets-upload-session']);
});

test('a session answer the gate cannot plan keeps the gate closed', async () => {
  const statuses = [];
  const log = await harness({
    session: { buckets: [] },
    steps: async ({ asset, session, version }) => {
      statuses.push(await session(), await session(), await asset());
      statuses.push(await version());
    },
  });
  assert.deepEqual(statuses, [409, 409, 409, 409]);
  assert.deepEqual(log.forwarded, ['POST assets-upload-session']);
});

test('failed sessions retry at most 11 times', async () => {
  const statuses = [];
  const log = await harness({
    hook: (name) =>
      name === 'provider:assets-upload-session' &&
      Response.json({ success: false }, { status: 500 }),
    steps: async ({ session }) => {
      for (let i = 0; i < 12; i++) statuses.push(await session());
    },
  });
  assert.deepEqual(statuses, [...Array(11).fill(500), 409]);
  assert.equal(log.forwarded.length, 11);
});

test('a hash in two buckets is refused, so it cannot inflate the budget', () => {
  assert.throws(() =>
    assetUploadPlan(
      Buffer.from(manifestFor(list)),
      Buffer.from(
        JSON.stringify({ result: { jwt: bulkJwt, buckets: [list, [list[0]]] } })
      )
    )
  );
});
