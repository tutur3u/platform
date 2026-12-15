import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startCfViteWorker } from '../../../scripts/ci/cf-vite-worker.mjs';
import { readBuildOutputConfig } from '../../../scripts/ci/cf-worker-parity.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const digest = (value) => createHash('sha256').update(value).digest('hex');

test(
  'real Worker initializes transactional DO storage and retains its fence after restart',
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
    const fence = (action) =>
      call('/admin/fence', {
        method: 'POST',
        body: JSON.stringify({ action }),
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

      const initialized = await fence('reset');
      assert.equal(initialized.status, 200);
      const initial = await initialized.json();
      assert.equal(initial.fence.tripped, false);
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
      const tripped = await fence('trip');
      assert.equal(tripped.status, 200);
      const stopped = await tripped.json();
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
      assert.deepEqual(await restored.json(), stopped);
      await checkStopped();
      const afterDenied = await call('/admin/budget');
      assert.equal(afterDenied.status, 200);
      assert.deepEqual(await afterDenied.json(), stopped);
      const reset = await fence('reset');
      assert.equal(reset.status, 200);
      assert.equal((await reset.json()).fence.tripped, false);
    } finally {
      await worker.close();
    }
  }
);
