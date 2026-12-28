import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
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

// Only this disposable, module-local predecessor seeds KV. Neither Worker
// build has an initialization route. Use the plugin's own Miniflare version
// and persistence layout so that the real Worker can reopen the same object.
async function seedPredecessor(operations = 19997, requests = 0) {
  const parent = process.env.CF_VITE_TEST_PERSIST_PATH;
  assert.ok(parent);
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
  const { Miniflare, convertV4MiniflareOptions } = createRequire(
    import.meta.resolve('@cloudflare/vite-plugin')
  )('miniflare');
  const predecessor = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      cf: false,
      enableDevRegistry: false,
      telemetry: { enabled: false },
      resourcePersistencePath: join(fixture, 'v3'),
      name: 'tuturuuu-turbo-cache',
      compatibilityDate: '2026-09-28',
      modules: true,
      durableObjects: {
        BUDGET: { className: 'TurboCacheBudget', useSQLite: true },
      },
      script: `
        export class TurboCacheBudget {
          constructor(ctx) { this.storage = ctx.storage }
          async fetch() {
            if (await this.storage.get('budget-v2') !== undefined)
              throw new Error('fixture already exists')
            await this.storage.put('budget-v2', ${JSON.stringify(prior)})
            await this.storage.put('snapshot-operations-v1', { month: '${prior.month}', count: ${operations} })
            await this.storage.put('pilot-usage-v1', {requests: ${requests},writes:0,bytes:0})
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
  // restart() re-reads this environment. close() restores it and removes
  // the parent tree, including the fixture. No concurrent access to KV.
  process.env.CF_VITE_TEST_PERSIST_PATH = fixture;
  return prior;
}

test(
  'real Worker refuses initialization and retains an established budget and fence after restart',
  {
    timeout: 120_000,
  },
  async () => {
    const emitted = process.env.TURBO_CACHE_TEST_BUILD_OUTPUT === '1';
    const expected = process.env.TURBO_CACHE_EXPECTED_MODE ?? 'off';
    const writable = expected === 'read-write';
    assert.ok(expected === 'off' || (emitted && writable));
    if (emitted) {
      const binding = readBuildOutputConfig(root).worker.env.TURBO_CACHE_MODE;
      assert.equal(binding.type, 'text');
      assert.equal(binding.value, expected);
    }
    const admin = randomUUID() + randomUUID();
    const token = randomUUID() + randomUUID();
    const worker = await startCfViteWorker({
      root,
      mode: emitted ? 'build-output' : 'source',
      secrets: {
        TURBO_CACHE_ADMIN_TOKEN_SHA256: digest(admin),
        TURBO_CACHE_TOKENS: JSON.stringify([
          {
            id: 'runtime-fixture',
            sha256: digest(token),
            read: ['fixture'],
            write: 'fixture',
          },
        ]),
      },
    });
    const call = (path, { auth = admin, ...init } = {}) =>
      worker.fetch(path, {
        ...init,
        headers: {
          ...init.headers,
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
    const checkStatus = async (status) => {
      const response = await call('/v8/artifacts/status', { auth: token });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status });
    };
    const hash = '0123456789abcdef';
    const body = 'fixture';
    // Disposable client-side signature. The Worker requires and stores the tag.
    const tag = createHmac('sha256', randomUUID())
      .update(JSON.stringify({ hash, teamId: 'fixture' }))
      .update(body)
      .digest('base64');
    const artifact = (method) =>
      call('/v8/artifacts/' + hash, {
        method,
        auth: token,
        ...(method === 'PUT'
          ? { body, headers: { 'x-artifact-tag': tag } }
          : {}),
      });
    const checkStopped = async () => {
      for (const method of ['GET', 'PUT']) {
        if (writable) {
          const denied = await artifact(method);
          const code = method === 'GET' ? 'not_found' : 'cache_paused';
          assert.equal(denied.status, method === 'GET' ? 404 : 503);
          assert.equal(denied.headers.get('x-turbo-cache-denied'), 'fenced');
          assert.deepEqual(await denied.json(), {
            error: { code, message: code },
          });
          continue;
        }
        const disabled = await call('/v8/artifacts/0123456789abcdef', {
          method,
          auth: token,
          ...(method === 'PUT' ? { body: 'fixture' } : {}),
        });
        assert.equal(disabled.status, 503);
        assert.deepEqual(await disabled.json(), {
          error: { code: 'cache_disabled', message: 'cache_disabled' },
        });
      }
    };
    try {
      await checkStatus(writable ? 'paused' : 'disabled');
      for (const path of ['/admin/budget', '/admin/fence']) {
        const denied = await call(path, { auth: 'invalid-disposable-fixture' });
        assert.equal(denied.status, 401);
        await denied.arrayBuffer();
      }
      const missing = await call('/admin/budget');
      assert.equal(missing.status, 503);
      assert.deepEqual(await missing.json(), { error: 'budget_unavailable' });

      for (const action of ['trip', 'reset']) {
        const refused = await fence(action);
        assert.equal(refused.status, 503);
        assert.deepEqual(await refused.json(), { error: 'budget_unavailable' });
      }
      const prior = await seedPredecessor();
      await worker.restart();
      const initial = await call('/admin/budget');
      assert.equal(initial.status, 200);
      assert.deepEqual(await initial.json(), prior);
      await checkStatus(writable ? 'enabled' : 'disabled');
      if (writable) {
        const unsigned = await call('/v8/artifacts/' + hash, {
          method: 'PUT',
          auth: token,
          body,
        });
        assert.equal(unsigned.status, 400);
        assert.equal((await unsigned.json()).error.code, 'signature_required');
        const put = await artifact('PUT');
        assert.equal(put.status, 202);
        assert.deepEqual(await put.json(), { urls: ['fixture/' + hash] });
        const get = await artifact('GET');
        assert.equal(get.status, 200);
        assert.equal(get.headers.get('x-artifact-tag'), tag);
        assert.equal(await get.text(), body);
      }
      const charged = writable
        ? {
            ...prior,
            dailyClassA: prior.dailyClassA + 1,
            monthlyClassA: prior.monthlyClassA + 1,
            dailyClassB: prior.dailyClassB + 1,
            dailyWriteBytes: prior.dailyWriteBytes + Buffer.byteLength(body),
          }
        : prior;
      const afterTraffic = await call('/admin/budget');
      assert.equal(afterTraffic.status, 200);
      assert.deepEqual(await afterTraffic.json(), charged);
      const tripped = await fence('trip');
      assert.equal(tripped.status, 200);
      const stopped = await tripped.json();
      assert.deepEqual(stopped, { ...charged, fence: stopped.fence });
      assert.equal(stopped.fence.tripped, true);
      assert.equal(stopped.fence.reason, 'operator');
      const duplicate = await fence('trip');
      assert.equal(duplicate.status, 200);
      assert.deepEqual(await duplicate.json(), stopped);

      await checkStatus(writable ? 'paused' : 'disabled');
      await checkStopped();
      await worker.restart();
      await checkStatus(writable ? 'paused' : 'disabled');
      const restored = await call('/admin/budget');
      assert.equal(restored.status, 200);
      assert.equal(restored.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await restored.json(), {
        ...charged,
        fence: stopped.fence,
      });
      await checkStopped();
      const afterDenied = await call('/admin/budget');
      assert.equal(afterDenied.status, 200);
      assert.deepEqual(await afterDenied.json(), stopped);
      const expectedSha256 = afterDenied.headers.get(
        'x-budget-snapshot-sha256'
      );
      assert.match(expectedSha256, /^[a-f0-9]{64}$/);
      const bare = await fence('reset');
      assert.equal(bare.status, 400);
      await bare.arrayBuffer();
      const reset = await fence('reset', expectedSha256);
      assert.equal(reset.status, 200);
      assert.deepEqual(await reset.json(), {
        ...stopped,
        fence: { tripped: false },
      });
      const replay = await fence('reset', expectedSha256);
      assert.equal(replay.status, 409);
      await replay.arrayBuffer();
      await checkStatus(writable ? 'enabled' : 'disabled');
      if (writable) {
        await worker.restart();
        const last = await artifact('GET');
        assert.equal(last.status, 200);
        assert.equal(await last.text(), body);
        await worker.restart();
        await checkStatus('paused');
        for (const method of ['GET', 'PUT']) {
          const refused = await artifact(method);
          assert.equal(refused.status, method === 'GET' ? 404 : 503);
          assert.equal(
            refused.headers.get('x-turbo-cache-denied'),
            'monthly-operations'
          );
          await refused.arrayBuffer();
        }
      }
    } finally {
      await worker.close();
    }
  }
);

function assertPilotBatch(responses, method, expected) {
  for (const response of responses) {
    assert.match(response.headers.get('x-fixture-ops') ?? '', /^[01]$/);
    if (!response.ok) {
      assert.equal(response.status, method === 'PUT' ? 503 : 404);
      assert.match(
        response.headers.get('x-turbo-cache-denied') ?? '',
        /^(duplicate|paused)$/
      );
    }
  }
  if (expected === 0) {
    assert.ok(
      responses.some(
        (r) => r.headers.get('x-turbo-cache-denied') === 'duplicate'
      ),
      method + ' must reject a persisted duplicate'
    );
  }
  assert.equal(
    responses.filter((r) => r.ok).length,
    expected,
    method + ': ' + responses.map((r) => r.status)
  );
  assert.equal(
    responses.reduce((n, r) => n + Number(r.headers.get('x-fixture-ops')), 0),
    expected
  );
}

test('replay proof rejects missing counters and an all-paused batch', () => {
  const denied = (reason) =>
    new Response(null, {
      status: 404,
      headers: { 'x-turbo-cache-denied': reason, 'x-fixture-ops': '0' },
    });
  const batch = Array.from({ length: 4 }, () => denied('paused'));
  assert.throws(
    () => assertPilotBatch(batch, 'GET', 0),
    /must reject a persisted duplicate/
  );
  batch[0] = denied('duplicate');
  assertPilotBatch(batch, 'GET', 0);
  batch[1].headers.delete('x-fixture-ops');
  assert.throws(() => assertPilotBatch(batch, 'GET', 0), {
    code: 'ERR_ASSERTION',
    operator: 'match',
  });
});

for (const limited of [false, true])
  test(
    limited
      ? 'emitted pilot stops both methods across restarts with two requests left'
      : 'emitted pilot spends each operation once across concurrent requests and restart',
    {
      skip:
        process.env.TURBO_CACHE_EXPECTED_MODE !== 'read-write' ||
        process.env.TURBO_CACHE_TEST_BUILD_OUTPUT !== '1',
      timeout: 60000,
    },
    async () => {
      const { Miniflare, convertV4MiniflareOptions } = createRequire(
        import.meta.resolve('@cloudflare/vite-plugin')
      )('miniflare');
      const parent = mkdtempSync(join(tmpdir(), 'cf-vite-worker-'));
      const previous = process.env.CF_VITE_TEST_PERSIST_PATH;
      process.env.CF_VITE_TEST_PERSIST_PATH = parent;
      const token = randomUUID() + randomUUID();
      const name = 'tuturuuu-turbo-cache';
      const url =
        'https://cache.tuturuuu.com/v8/artifacts/' +
        digest('turbo-v3/Linux/X64/main/type-check');
      const artifact = join(
        root,
        '.cloudflare/output/v1/workers/default/bundle/index.js'
      );
      try {
        await seedPredecessor(19996, limited ? 998 : 0);
        const options = {
          host: '127.0.0.1',
          port: 0,
          cf: false,
          enableDevRegistry: false,
          telemetry: { enabled: false },
          resourcePersistencePath: join(
            process.env.CF_VITE_TEST_PERSIST_PATH,
            'v3'
          ),
          name,
          compatibilityDate: '2026-09-28',
          durableObjects: {
            BUDGET: { className: 'TurboCacheBudget', useSQLite: true },
          },
          r2Buckets: ['ARTIFACTS'],
          bindings: {
            TURBO_CACHE_MODE: 'read-write',
            TURBO_CACHE_REQUIRE_SIGNATURE: 'true',
            TURBO_CACHE_TOKENS: JSON.stringify([
              {
                id: 'pilot-' + Math.floor(Date.now() / 1000),
                sha256: digest(token),
                read: ['pilot'],
                write: 'pilot',
              },
            ]),
          },
          modulesRoot: dirname(artifact),
          modules: [
            {
              type: 'ESModule',
              path: join(dirname(artifact), 'instrument.mjs'),
              contents: `
          import worker from './index.js';
          export { TurboCacheBudget } from './index.js';
          export default { async fetch(req,env,ctx) {
            let ops=0;
            const bucket={};
            for(const method of ['head','put','get']) bucket[method]=(...args)=>{ops++;return env.ARTIFACTS[method](...args)};
            const result=await worker.fetch(req,{...env,ARTIFACTS:bucket},ctx);
            const response=new Response(result.body,result);
            response.headers.set('x-fixture-ops',String(ops));
            return response;
          }};
        `,
            },
            { type: 'ESModule', path: artifact },
          ],
        };
        for (const [slot, count, expected] of limited
          ? [
              ['0', 1, 1],
              ['1', 1, -1],
              ['2', 1, -1],
            ]
          : [
              ['0', 4, 1],
              ['0', 4, 0],
              ['1', 1, 1],
            ]) {
          const worker = new Miniflare(convertV4MiniflareOptions(options));
          try {
            for (const method of ['PUT', 'GET']) {
              const responses = await Promise.all(
                Array.from({ length: count }, () =>
                  worker.dispatchFetch(url, {
                    method,
                    headers: {
                      authorization: 'Bearer ' + token,
                      'x-snapshot-slot': slot,
                      'x-artifact-tag': 'c2lnbmF0dXJl',
                    },
                    ...(method === 'PUT' ? { body: 'pilot' } : {}),
                  })
                )
              );
              if (expected === -1) {
                for (const response of responses) {
                  assert.equal(response.status, method === 'GET' ? 404 : 503);
                  assert.equal(
                    response.headers.get('x-turbo-cache-denied'),
                    'fenced'
                  );
                  assert.equal(response.headers.get('x-fixture-ops'), '0');
                }
              } else assertPilotBatch(responses, method, expected);
              for (const response of responses) {
                if (response.ok && method === 'GET')
                  assert.equal(await response.text(), 'pilot');
                else await response.arrayBuffer();
              }
            }
          } finally {
            await worker.dispose();
          }
        }
      } finally {
        if (previous === undefined)
          delete process.env.CF_VITE_TEST_PERSIST_PATH;
        else process.env.CF_VITE_TEST_PERSIST_PATH = previous;
        rmSync(parent, { recursive: true, force: true });
      }
    }
  );
