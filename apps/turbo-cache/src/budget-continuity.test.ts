import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './auth';
import type { BudgetState } from './budget';
import type { CacheMode, Env } from './config';
import {
  createBudgetNamespace,
  FakeBucket,
  FakeStorage,
  TOKENS,
  tokenRegistry,
} from './test-fakes';
import { createHandler } from './worker';

const START = '2026-10-30T23:59:30.000Z';
const ARTIFACT = '/v8/artifacts/0123456789abcdef';
const prior: BudgetState = {
  day: '2026-10-30',
  month: '2026-10',
  dailyClassA: 7,
  dailyClassB: 11,
  dailyWriteBytes: 83,
  monthlyClassA: 29,
  fence: { tripped: false },
};
const operator = { tripped: true, reason: 'operator', at: START };

async function fixture() {
  let clock = new Date(START);
  const now = () => clock;
  const storage = new FakeStorage();
  const bucket = new FakeBucket(now);
  const registry = await tokenRegistry();
  const admin = await sha256Hex(TOKENS.admin);

  function start(mode: CacheMode) {
    let env: Env;
    const { namespace, counter } = createBudgetNamespace(
      storage,
      () => env,
      now
    );
    const stub = namespace.get();
    env = {
      ARTIFACTS: bucket,
      BUDGET: {
        idFromName: namespace.idFromName,
        get(id) {
          expect(id).toBe('global');
          return stub;
        },
      },
      TURBO_CACHE_MODE: mode,
      TURBO_CACHE_TOKENS: registry,
      TURBO_CACHE_ADMIN_TOKEN_SHA256: admin,
      TURBO_CACHE_MONTHLY_CLASS_A_FENCE: '31',
    };
    const handle = createHandler({ deniedUntil: {}, now });
    const call = (path: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const token = path.startsWith('/admin/') ? TOKENS.admin : TOKENS.main;
      headers.set('authorization', 'Bearer ' + token);
      return handle(
        new Request('https://cache.test' + path, { ...init, headers }),
        env
      );
    };
    const read = async (path: string, init?: RequestInit) => {
      const response = await call(path, init);
      expect(response.status).toBe(200);
      return response.json();
    };
    return {
      counter,
      status: () => read('/v8/artifacts/status'),
      budget: () => read('/admin/budget'),
      fence: async (action: 'trip' | 'reset') => {
        const expectedSha256 =
          action === 'reset'
            ? (await call('/admin/budget')).headers.get(
                'x-budget-snapshot-sha256'
              )
            : undefined;
        return read('/admin/fence', {
          method: 'POST',
          body: JSON.stringify({ action, expectedSha256 }),
        });
      },
      get: () => call(ARTIFACT),
      put: () =>
        call(ARTIFACT, {
          method: 'PUT',
          body: 'bytes',
          headers: { 'content-length': '5', 'x-artifact-tag': 'c2ln' },
        }),
      loseNextReply(path: '/admit' | '/fence') {
        const send = stub.fetch.bind(stub);
        vi.spyOn(stub, 'fetch').mockImplementationOnce(async (input, init) => {
          expect(input).toBe('https://budget' + path);
          const response = await send(input, init);
          expect(response.status).toBe(200);
          throw new Error('reply lost after commit');
        });
      },
    };
  }

  return {
    start,
    storage,
    bucket,
    persisted: () => storage.get<BudgetState>('budget-v2'),
    at: (iso: string) => {
      clock = new Date(iso);
    },
  };
}

describe('budget continuity across Worker mode changes', () => {
  it('carries prior usage through fenced cutover, a cache round trip, rollback and restart', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', prior);
    await f.bucket.put(
      '_control/budget-v1',
      JSON.stringify({ ...prior, dailyClassB: 3 })
    );
    const off = f.start('off');
    expect(await off.status()).toEqual({ status: 'disabled' });
    const paused = { ...prior, fence: operator };
    expect(await off.fence('trip')).toEqual(paused);
    expect(await f.persisted()).toEqual(paused);

    const writable = f.start('read-write');
    expect(await writable.status()).toEqual({ status: 'paused' });
    expect(await writable.budget()).toEqual(paused);
    expect(await writable.fence('reset')).toEqual(prior);
    expect(await writable.status()).toEqual({ status: 'enabled' });
    const miss = await writable.get();
    expect(miss.status).toBe(404);
    expect(miss.headers.has('x-turbo-cache-denied')).toBe(false);
    expect((await writable.put()).status).toBe(202);
    const hit = await writable.get();
    expect(hit.status).toBe(200);
    expect(await hit.text()).toBe('bytes');
    const charged = {
      ...prior,
      dailyClassA: 8,
      dailyClassB: 13,
      dailyWriteBytes: 88,
      monthlyClassA: 30,
    };
    expect(await writable.budget()).toEqual(charged);

    const stopped = { ...charged, fence: operator };
    expect(await writable.fence('trip')).toEqual(stopped);
    const rollback = f.start('off');
    expect(await rollback.status()).toEqual({ status: 'disabled' });
    expect((await rollback.get()).status).toBe(503);
    expect((await rollback.put()).status).toBe(503);
    expect(rollback.counter.fetches).toBe(0);
    expect(await rollback.budget()).toEqual(stopped);
    const restarted = f.start('read-write');
    expect(await restarted.status()).toEqual({ status: 'paused' });
    expect(await restarted.budget()).toEqual(stopped);
    expect(await restarted.fence('reset')).toEqual(charged);
    expect(await (await restarted.get()).text()).toBe('bytes');
    expect(await f.persisted()).toEqual({ ...charged, dailyClassB: 14 });
    expect(f.bucket.controlOps).toEqual({ get: 0, head: 0, put: 1 });
    expect(f.bucket.ops).toEqual({ get: 3, head: 0, put: 1 });
  });

  it('recovers a committed operator pause after a lost response without a second mutation', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', prior);
    const writes = vi.spyOn(f.storage, 'put');
    const active = f.start('read-write');
    active.loseNextReply('/fence');
    await expect(active.fence('trip')).rejects.toThrow(
      'reply lost after commit'
    );
    expect(active.counter.fetches).toBe(1);
    const paused = { ...prior, fence: operator };
    expect(await f.start('off').budget()).toEqual(paused);
    const restarted = f.start('read-write');
    expect(await restarted.status()).toEqual({ status: 'paused' });
    const denied = await restarted.get();
    expect(denied.status).toBe(404);
    expect(denied.headers.get('x-turbo-cache-denied')).toBe('fenced');
    expect((await restarted.put()).status).toBe(503);
    expect(await f.persisted()).toEqual(paused);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(f.bucket.controlOps.get).toBe(0);
    expect(f.bucket.ops).toEqual({ get: 0, head: 0, put: 0 });
  });

  it('retains a committed reservation after a lost admission response without writing the artifact', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', prior);
    const active = f.start('read-write');
    active.loseNextReply('/admit');
    const failed = await active.put();
    expect(failed.status).toBe(503);
    expect(failed.headers.get('x-turbo-cache-denied')).toBe(
      'budget_unavailable'
    );
    expect(active.counter.fetches).toBe(1);
    expect(f.bucket.ops.put).toBe(0);
    const charged = {
      ...prior,
      dailyClassA: 8,
      dailyWriteBytes: 88,
      monthlyClassA: 30,
    };
    expect(await f.start('off').budget()).toEqual(charged);
    expect(await f.start('read-write').budget()).toEqual(charged);
    expect(await f.persisted()).toEqual(charged);
  });

  it('rolls daily usage on UTC midnight while retaining the operator stop and monthly usage', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', prior);
    const paused = { ...prior, fence: operator };
    expect(await f.start('off').fence('trip')).toEqual(paused);
    f.at('2026-10-31T00:00:00.000Z');
    const next = {
      ...prior,
      day: '2026-10-31',
      dailyClassA: 0,
      dailyClassB: 0,
      dailyWriteBytes: 0,
    };
    const active = f.start('read-write');
    expect(await active.budget()).toEqual({ ...next, fence: operator });
    expect((await active.put()).status).toBe(503);
    expect(await f.persisted()).toEqual(paused);
    expect(await active.fence('reset')).toEqual(next);
    expect(await f.persisted()).toEqual(next);
    expect((await f.start('read-write').put()).status).toBe(202);
    expect(await f.start('off').budget()).toEqual({
      ...next,
      dailyClassA: 1,
      dailyWriteBytes: 5,
      monthlyClassA: 30,
    });
  });

  it('keeps the last monthly admission fenced across rollback and the next month', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', { ...prior, monthlyClassA: 30 });
    const active = f.start('read-write');
    expect((await active.put()).status).toBe(202);
    const fence = { tripped: true, reason: 'monthly-class-a', at: START };
    const final = {
      ...prior,
      dailyClassA: 8,
      dailyWriteBytes: 88,
      monthlyClassA: 31,
      fence,
    };
    expect(await f.start('off').budget()).toEqual(final);
    f.at('2026-11-01T00:00:00.000Z');
    const restarted = f.start('read-write');
    expect(await restarted.status()).toEqual({ status: 'paused' });
    expect(await restarted.budget()).toEqual({
      day: '2026-11-01',
      month: '2026-11',
      dailyClassA: 0,
      dailyClassB: 0,
      dailyWriteBytes: 0,
      monthlyClassA: 0,
      fence,
    });
    expect((await restarted.get()).headers.get('x-turbo-cache-denied')).toBe(
      'fenced'
    );
    expect((await restarted.put()).status).toBe(503);
    expect(await f.persisted()).toEqual(final);
    expect(f.bucket.ops).toEqual({ get: 0, head: 0, put: 1 });
  });

  it('keeps a missing budget unavailable through mode changes without importing on demand', async () => {
    const f = await fixture();
    await f.bucket.put('_control/budget-v1', JSON.stringify(prior));
    expect(await f.start('off').status()).toEqual({ status: 'disabled' });
    const active = f.start('read-write');
    expect(await active.status()).toEqual({ status: 'paused' });
    expect((await active.put()).status).toBe(503);
    const denied = await f.start('read-write').get();
    expect(denied.headers.get('x-turbo-cache-denied')).toBe(
      'budget_unavailable'
    );
    expect(await f.persisted()).toBeUndefined();
    expect(f.bucket.controlOps.get).toBe(0);
    expect(f.bucket.ops).toEqual({ get: 0, head: 0, put: 0 });
  });

  it('allows a resumed writer after a cached denial expires without a second reset', async () => {
    const f = await fixture();
    await f.storage.put('budget-v2', { ...prior, fence: operator });
    const active = f.start('read-write');
    expect((await active.put()).status).toBe(503);
    expect(await active.fence('reset')).toEqual(prior);
    expect(await active.status()).toEqual({ status: 'enabled' });
    const calls = active.counter.fetches;
    f.at('2026-10-30T23:59:59.000Z');
    const denied = await active.put();
    expect(denied.status).toBe(503);
    expect(denied.headers.get('x-turbo-cache-denied')).toBe('paused');
    expect(active.counter.fetches).toBe(calls);
    expect(await f.persisted()).toEqual(prior);
    f.at('2026-10-31T00:00:30.000Z');
    expect((await active.put()).status).toBe(202);
    expect(await f.start('off').budget()).toEqual({
      day: '2026-10-31',
      month: '2026-10',
      dailyClassA: 1,
      dailyClassB: 0,
      dailyWriteBytes: 5,
      monthlyClassA: 30,
      fence: { tripped: false },
    });
    expect(f.bucket.ops.put).toBe(1);
  });
});
