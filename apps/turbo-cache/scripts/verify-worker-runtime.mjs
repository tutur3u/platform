import assert from 'node:assert/strict';
import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign as signBytes,
} from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startCfViteWorker } from '../../../scripts/ci/cf-vite-worker.mjs';
import { readBuildOutputConfig } from '../../../scripts/ci/cf-worker-parity.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const digest = (value) => createHash('sha256').update(value).digest('hex');

const NAME = 'tuturuuu-turbo-cache';
const COMPATIBILITY_DATE = '2026-09-28';
const SNAPSHOT = '/v1/snapshots/type-check';
const TAG = `${'A'.repeat(86)}==`;

function loadMiniflare() {
  return createRequire(import.meta.resolve('@cloudflare/vite-plugin'))(
    'miniflare'
  );
}

function runtimeOptions(persist) {
  return {
    host: '127.0.0.1',
    port: 0,
    cf: false,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    resourcePersistencePath: join(persist, 'v3'),
    name: NAME,
    compatibilityDate: COMPATIBILITY_DATE,
    durableObjects: {
      BUDGET: { className: 'TurboCacheBudget', useSQLite: true },
    },
  };
}

// Only this disposable, module-local predecessor seeds KV. Use the plugin's own
// Miniflare version and persistence layout so that the real Worker can reopen
// the same object.
async function seedPredecessor(parent, spend = 0) {
  assert.equal(dirname(parent), resolve(tmpdir()));
  assert.match(basename(parent), /^cf-vite-worker-[a-zA-Z0-9]{6}$/);
  const fixture = mkdtempSync(join(parent, 'seeded-'));
  const day = new Date().toISOString().slice(0, 10);
  const prior = {
    day,
    month: day.slice(0, 7),
    dailyClassA: 2,
    dailyClassB: 3,
    dailyWriteBytes: 4,
    monthlyClassA: 5,
    fence: { tripped: false },
  };
  const { Miniflare, convertV4MiniflareOptions } = loadMiniflare();
  const predecessor = new Miniflare(
    convertV4MiniflareOptions({
      ...runtimeOptions(fixture),
      modules: true,
      script: `
        export class TurboCacheBudget {
          constructor(ctx) { this.storage = ctx.storage }
          async fetch() {
            if (await this.storage.get('budget-v2') !== undefined)
              throw new Error('fixture already exists')
            await this.storage.put('budget-v2', ${JSON.stringify(prior)})
            await this.storage.put('snapshot-operations-v1', { month: '${prior.month}', count: 10 })
            await this.storage.put('spend-v1', { month: '${prior.month}', nanos: ${spend} })
            return new Response(null, { status: 204 })
          }
        }
        export default { fetch() { return new Response(null, { status: 404 }) } }
        `,
    })
  );
  try {
    const budget = await predecessor.getDurableObjectNamespace('BUDGET');
    const object = budget.get(budget.idFromName('global'));
    assert.equal((await object.fetch('https://fixture.invalid/')).status, 204);
  } finally {
    await predecessor.dispose();
  }
  return { fixture, prior };
}

test(
  'operator routes refuse a missing budget and keep a stop across restarts',
  { timeout: 120_000 },
  async () => {
    const emitted = process.env.TURBO_CACHE_TEST_BUILD_OUTPUT === '1';
    const expected = process.env.TURBO_CACHE_EXPECTED_MODE ?? 'off';
    assert.ok(expected === 'off' || (emitted && expected === 'read-write'));
    if (emitted) {
      const binding = readBuildOutputConfig(root).worker.env.TURBO_CACHE_MODE;
      assert.equal(binding.type, 'text');
      assert.equal(binding.value, expected);
    }
    const admin = randomUUID() + randomUUID();
    const worker = await startCfViteWorker({
      root,
      mode: emitted ? 'build-output' : 'source',
      secrets: { TURBO_CACHE_ADMIN_TOKEN_SHA256: digest(admin) },
    });
    const call = (path, { auth = admin, ...init } = {}) =>
      worker.fetch(path, {
        ...init,
        headers: {
          authorization: `Bearer ${auth}`,
          'content-type': 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
      });
    const fence = (action, expectedSha256) =>
      call('/admin/fence', {
        method: 'POST',
        body: JSON.stringify({ action, expectedSha256 }),
      });
    try {
      for (const path of ['/admin/budget', '/admin/fence']) {
        const denied = await call(path, { auth: 'invalid-disposable-fixture' });
        assert.equal(denied.status, 401);
        await denied.arrayBuffer();
      }
      // Snapshots answer only on their public address.
      const elsewhere = await call(SNAPSHOT);
      assert.equal(elsewhere.status, 404);
      await elsewhere.arrayBuffer();
      const missing = await call('/admin/budget');
      assert.equal(missing.status, 503);
      assert.deepEqual(await missing.json(), { error: 'budget_unavailable' });
      for (const action of ['trip', 'reset']) {
        const refused = await fence(action);
        assert.equal(refused.status, 503);
        assert.deepEqual(await refused.json(), { error: 'budget_unavailable' });
      }

      const { fixture, prior } = await seedPredecessor(
        process.env.CF_VITE_TEST_PERSIST_PATH
      );
      // restart() re-reads this environment. close() restores it and removes
      // the parent tree, including the fixture. No concurrent access to KV.
      process.env.CF_VITE_TEST_PERSIST_PATH = fixture;
      await worker.restart();
      const initial = await call('/admin/budget');
      assert.equal(initial.status, 200);
      assert.deepEqual(await initial.json(), prior);

      const stopped = await (await fence('trip')).json();
      assert.deepEqual(stopped, { ...prior, fence: stopped.fence });
      assert.equal(stopped.fence.reason, 'operator');
      assert.deepEqual(await (await fence('trip')).json(), stopped);
      await worker.restart();
      const restored = await call('/admin/budget');
      assert.equal(restored.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await restored.json(), stopped);
      const expectedSha256 = restored.headers.get('x-budget-snapshot-sha256');
      assert.match(expectedSha256, /^[a-f0-9]{64}$/);
      for (const [approval, status] of [
        [undefined, 400],
        [expectedSha256, 200],
        [expectedSha256, 409],
      ]) {
        const reset = await fence('reset', approval);
        assert.equal(reset.status, status);
        await reset.arrayBuffer();
      }
      assert.deepEqual(await (await call('/admin/budget')).json(), prior);
    } finally {
      await worker.close();
    }
  }
);

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

function token(runId, change = {}) {
  const now = Math.floor(Date.now() / 1000);
  const ref = 'refs/heads/main';
  const workflow = `tutur3u/platform/.github/workflows/type-check.yaml@${ref}`;
  const part = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${part({ alg: 'RS256', kid: 'fixture' })}.${part({
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'https://cache.tuturuuu.com',
    repository: 'tutur3u/platform',
    repository_id: '536896722',
    repository_owner_id: '107694301',
    runner_environment: 'github-hosted',
    workflow_ref: workflow,
    job_workflow_ref: workflow,
    ref,
    event_name: 'push',
    run_id: String(runId),
    run_attempt: '1',
    environment: 'turbo-cache-main',
    iat: now,
    nbf: now,
    exp: now + 300,
    ...change,
  })}`;
  return `${input}.${signBytes('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`;
}

// The emitted bundle runs in workerd with its real R2 and Durable Object. Only
// GitHub's key list is replaced, and every other outbound request fails.
for (const nearStop of [false, true])
  test(
    nearStop
      ? 'emitted Worker stops reads and writes at the spending limit across restarts'
      : 'emitted Worker stores each main run once and serves the newest',
    {
      skip: process.env.TURBO_CACHE_TEST_BUILD_OUTPUT !== '1',
      timeout: 60_000,
    },
    async () => {
      const { Miniflare, Response, convertV4MiniflareOptions } =
        loadMiniflare();
      const parent = mkdtempSync(join(tmpdir(), 'cf-vite-worker-'));
      const artifact = join(
        root,
        '.cloudflare/output/v1/workers/default/bundle/index.js'
      );
      const admin = randomUUID() + randomUUID();
      let keyRequests = 0;
      let worker;
      try {
        const { fixture } = await seedPredecessor(
          parent,
          nearStop ? 15_000_000_000 - 1 : 0
        );
        const start = () =>
          new Miniflare(
            convertV4MiniflareOptions({
              ...runtimeOptions(fixture),
              r2Buckets: ['ARTIFACTS'],
              bindings: {
                TURBO_CACHE_MODE: 'read-write',
                TURBO_CACHE_ADMIN_TOKEN_SHA256: digest(admin),
              },
              modulesRoot: dirname(artifact),
              modules: [{ type: 'ESModule', path: artifact }],
              outboundService(request) {
                assert.equal(
                  request.url,
                  'https://token.actions.githubusercontent.com/.well-known/jwks'
                );
                keyRequests += 1;
                return Response.json({
                  keys: [
                    { ...publicKey.export({ format: 'jwk' }), kid: 'fixture' },
                  ],
                });
              },
            })
          );
        const send = async (auth, body, method) => {
          const response = await worker.dispatchFetch(
            `https://cache.tuturuuu.com${SNAPSHOT}`,
            {
              method: method ?? (body ? 'PUT' : 'GET'),
              headers: {
                authorization: `Bearer ${auth}`,
                'x-artifact-tag': TAG,
              },
              ...(body ? { body } : {}),
            }
          );
          return {
            status: response.status,
            denied: response.headers.get('x-turbo-cache-denied'),
            tag: response.headers.get('x-artifact-tag'),
            length: response.headers.get('content-length'),
            text: await response.text(),
          };
        };
        const put = (run, body) => send(token(run), body);
        const get = () => send(token(900));

        worker = start();
        if (nearStop) {
          assert.equal((await put(100, 'first')).denied, 'fenced');
          await worker.dispose();
          worker = start();
          assert.equal((await put(101, 'first')).denied, 'fenced');
          assert.equal((await get()).denied, 'fenced');
        } else {
          assert.equal((await get()).denied, 'empty');
          const racing = await Promise.all([
            put(100, 'first'),
            put(100, 'first'),
            put(100, 'first'),
          ]);
          assert.deepEqual(
            racing.map(({ status }) => status).sort(),
            [201, 409, 409]
          );
          await worker.dispose();
          worker = start();
          assert.equal((await put(100, 'again')).denied, 'not-newer');
          {
            const { status, text, tag, length } = await get();
            assert.deepEqual(
              [status, text, tag, length],
              [200, 'first', TAG, '5']
            );
          }
          assert.equal((await put(102, 'newest')).status, 201);
          assert.equal((await put(101, 'late')).denied, 'not-newer');
          assert.equal((await get()).text, 'newest');

          // R2 itself refuses a second object under the same name.
          const bucket = await worker.getR2Bucket('ARTIFACTS');
          await bucket.put('v2/type-check/103', 'kept');
          assert.equal((await put(103, 'replaced')).status, 409);
          assert.equal(
            await (await bucket.get('v2/type-check/103')).text(),
            'kept'
          );
          assert.equal((await get()).text, 'newest');

          const valid = token(104);
          const pull = { event_name: 'pull_request', ref: 'refs/pull/1/merge' };
          for (const [auth, method, status] of [
            [valid, 'DELETE', 405],
            [token(104, pull), 'GET', 401],
            [token(104, pull), 'PUT', 401],
            [`${valid.slice(0, -8)}AAAAAAAA`, 'PUT', 401],
            [token(104, { exp: 1 }), 'PUT', 401],
            ['stored-token-'.repeat(4), 'PUT', 401],
          ])
            assert.equal(
              (await send(auth, method === 'PUT' ? 'x' : undefined, method))
                .status,
              status,
              method
            );

          // A stop from main is durable. Only the operator route clears it.
          const stops = async (method, auth, body) => {
            const host = method === 'PUT' ? 'cache.tuturuuu.com' : 'admin.test';
            const path = method === 'PUT' ? '/v1' : '/admin';
            const response = await worker.dispatchFetch(
              `https://${host}${path}/stops/type-check`,
              { method, headers: { authorization: `Bearer ${auth}` }, body }
            );
            return { status: response.status, body: await response.json() };
          };
          const clear = JSON.stringify({ action: 'clear', run: 105 });
          assert.equal((await stops('PUT', token(105, pull))).status, 401);
          assert.equal((await stops('PUT', token(105))).status, 200);
          assert.equal((await get()).text, 'newest');
          await worker.dispose();
          worker = start();
          assert.equal((await stops('GET', admin)).body.run, 105);
          assert.equal((await stops('POST', token(105), clear)).status, 401);
          assert.equal((await stops('POST', admin, clear)).status, 200);
          assert.equal((await stops('GET', admin)).body.run, null);
        }
        // One key list for each started instance, however many callers.
        assert.equal(keyRequests, 2);
      } finally {
        await worker?.dispose();
        rmSync(parent, { recursive: true, force: true });
      }
    }
  );
