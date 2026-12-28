import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './auth';
import { emptyState } from './budget';
import { BUDGET_STORAGE_KEY, TurboCacheBudget } from './budget-object';
import type { Env } from './config';
import {
  createBudgetNamespace,
  FakeBucket,
  FakeStorage,
  TOKENS,
  tokenRegistry,
} from './test-fakes';
import { createHandler } from './worker';

const HASH = '0123456789abcdef';

async function fixture(overrides: Partial<Env> = {}) {
  let clock = new Date('2026-10-23T00:00:00Z');
  const bucket = new FakeBucket(() => clock);
  const storage = new FakeStorage();
  let env: Env;
  const { namespace, counter } = createBudgetNamespace(
    storage,
    () => env,
    () => clock
  );
  env = {
    ARTIFACTS: bucket,
    BUDGET: namespace,
    TURBO_CACHE_MODE: 'read-write',
    TURBO_CACHE_TOKENS: await tokenRegistry(),
    TURBO_CACHE_ADMIN_TOKEN_SHA256: await sha256Hex(TOKENS.admin),
    ...overrides,
  };
  await storage.put(BUDGET_STORAGE_KEY, emptyState(clock));
  const call = (
    method = 'PUT',
    path = `/v8/artifacts/${HASH}`,
    token = TOKENS.main,
    body = 'x'
  ) =>
    createHandler({ deniedUntil: {}, now: () => clock })(
      new Request(`https://cache.test${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'content-length': String(body.length),
          'x-artifact-tag': 'c2ln',
        },
        ...(method === 'GET' || method === 'HEAD' ? {} : { body }),
      }),
      env
    );
  return {
    bucket,
    storage,
    env,
    counter,
    call,
    advance: () => {
      clock = new Date(clock.getTime() + 86_400_000);
    },
  };
}

describe('durable admission cost regressions', () => {
  it('bounds fresh-isolate denials to one DO call and zero writes across restarts', async () => {
    const f = await fixture({ TURBO_CACHE_DAILY_CLASS_A: '1' });
    expect((await f.call()).status).toBe(202);
    await f.call();
    await f.call();
    const requests = f.counter.fetches;
    const writes = vi.spyOn(f.bucket, 'put');
    const storageWrites = vi.spyOn(f.storage, 'put');
    for (let i = 0; i < 12; i++) expect((await f.call()).status).toBe(503);
    expect(f.counter.fetches).toBe(requests + 12);
    expect(writes).not.toHaveBeenCalled();
    expect(storageWrites).not.toHaveBeenCalled();
    f.advance();
    expect((await f.call()).status).toBe(202);
  });

  it('does not rewrite durable state when racing admission already exhausted the cap', async () => {
    const f = await fixture();
    const state = {
      ...emptyState(new Date('2026-10-23T00:00:00Z')),
      fence: {
        tripped: true,
        reason: 'operator',
        at: '2026-10-23T00:00:00.000Z',
      },
    };
    await f.storage.put(BUDGET_STORAGE_KEY, state);
    const storageWrites = vi.spyOn(f.storage, 'put');
    const puts = f.bucket.ops.put;
    const stub = f.env.BUDGET.get(f.env.BUDGET.idFromName('global'));
    for (let i = 0; i < 10; i++) {
      const response = await stub.fetch('https://budget/admit', {
        method: 'POST',
        body: JSON.stringify({ operation: 'class-a', count: 1, bytes: 1 }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        allowed: false,
        reason: 'fenced',
      });
    }
    expect(storageWrites).not.toHaveBeenCalled();
    expect(f.bucket.ops.put).toBe(puts);
  });

  it('fails closed without provisioned DO state', async () => {
    const f = await fixture();
    f.storage.values.delete(BUDGET_STORAGE_KEY);
    expect((await f.call()).status).toBe(503);
    expect(f.counter.fetches).toBe(1);
    expect(f.bucket.ops.put).toBe(0);
  });

  it('retains an unknown committed reservation after restart without retrying', async () => {
    const f = await fixture({ TURBO_CACHE_DAILY_CLASS_A: '1' });
    const transaction = f.storage.transaction.bind(f.storage);
    const writes = vi
      .spyOn(f.storage, 'transaction')
      .mockImplementationOnce(async (callback) => {
        await transaction(callback);
        throw new Error('response lost after commit');
      });
    expect((await f.call()).status).toBe(503);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(f.bucket.ops.put).toBe(0);
    for (let i = 0; i < 12; i++) expect((await f.call()).status).toBe(503);
    expect(f.bucket.ops.put).toBe(0);
    expect(await f.storage.get(BUDGET_STORAGE_KEY)).toMatchObject({
      dailyClassA: 1,
    });
  });

  it('does not retry a failed reservation or grant artifact access', async () => {
    const f = await fixture();
    const writes = vi
      .spyOn(f.storage, 'put')
      .mockRejectedValue(new Error('unavailable'));
    expect((await f.call()).status).toBe(503);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(f.counter.fetches).toBe(1);
    expect(f.bucket.ops.put).toBe(0);
  });

  it('serializes racing transactions and coalesces repeated stop/reset mutations', async () => {
    const f = await fixture({ TURBO_CACHE_DAILY_CLASS_A: '1' });
    const object = new TurboCacheBudget(
      { storage: f.storage },
      f.env,
      () => new Date('2026-10-23T00:00:00Z')
    );
    const writes = vi.spyOn(f.storage, 'put');
    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        object.fetch(
          new Request('https://budget/admit', {
            method: 'POST',
            body: JSON.stringify({ operation: 'class-a', count: 1, bytes: 1 }),
          })
        )
      )
    );
    const results = await Promise.all(
      responses.map((response) => response.json())
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
    expect(writes.mock.calls.map(([key]) => key)).toEqual([
      'snapshot-operations-v1',
      BUDGET_STORAGE_KEY,
    ]);
    expect(await f.storage.get('snapshot-operations-v1')).toEqual({
      month: '2026-10',
      count: 1,
    });
    for (const action of ['trip', 'trip', 'trip']) {
      expect(
        (
          await f.call(
            'POST',
            '/admin/fence',
            TOKENS.admin,
            JSON.stringify({ action })
          )
        ).status
      ).toBe(200);
    }
    const snapshot = await f.call('GET', '/admin/budget', TOKENS.admin);
    const expectedSha256 = snapshot.headers.get('x-budget-snapshot-sha256');
    for (const status of [200, 409, 409]) {
      expect(
        (
          await f.call(
            'POST',
            '/admin/fence',
            TOKENS.admin,
            JSON.stringify({ action: 'reset', expectedSha256 })
          )
        ).status
      ).toBe(status);
    }
    expect(
      writes.mock.calls.filter(([key]) => key === BUDGET_STORAGE_KEY)
    ).toHaveLength(3);
    // Exactly one additional write rotates the successful resume approval.
    expect(
      writes.mock.calls.filter(([key]) => key === 'snapshot-operations-v1')
    ).toHaveLength(1);
    expect(writes).toHaveBeenCalledTimes(5);
  });

  it('fits the largest permitted batch into the configured subrequest envelope', async () => {
    const f = await fixture();
    f.env.TURBO_CACHE_TOKENS = JSON.stringify([
      {
        id: 'ci-main',
        sha256: await sha256Hex(TOKENS.main),
        read: ['a', 'b', 'c', 'd'],
      },
    ]);
    const config = readFileSync(
      new URL('../cloudflare.config.ts', import.meta.url),
      'utf8'
    );
    const limit = Number(/subrequests: (\d+)/.exec(config)?.[1]);
    const before = { ...f.bucket.ops };
    const controlBefore = { ...f.bucket.controlOps };
    const hashes = Array.from({ length: 50 }, (_, i) =>
      i.toString(16).padStart(16, '0')
    );
    const response = await f.call(
      'POST',
      '/v8/artifacts',
      TOKENS.main,
      JSON.stringify({ hashes })
    );
    expect(response.status).toBe(200);
    expect(f.bucket.ops.head - before.head).toBe(200);
    const r2 =
      f.bucket.ops.get -
      before.get +
      f.bucket.ops.head -
      before.head +
      f.bucket.ops.put -
      before.put;
    // Include the DO request and rate limiter as well as all nested R2 work.
    const control =
      f.bucket.controlOps.get -
      controlBefore.get +
      f.bucket.controlOps.put -
      controlBefore.put;
    expect(r2 + control + f.counter.fetches + 1).toBe(202);
    expect(r2 + control + f.counter.fetches + 1).toBeLessThanOrEqual(limit);
  });
});
