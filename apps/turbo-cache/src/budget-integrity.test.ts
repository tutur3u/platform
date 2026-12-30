import { describe, expect, it, vi } from 'vitest';
import { emptyState } from './budget';
import { BUDGET_STORAGE_KEY, TurboCacheBudget } from './budget-object';
import type { Env } from './config';
import { FakeBucket, FakeStorage } from './test-fakes';

const BUDGET_KEY = '_control/budget-v1';
const now = () => new Date('2026-10-23T00:00:00Z');

function fixture() {
  const bucket = new FakeBucket(now);
  const storage = new FakeStorage();
  const env: Env = {
    ARTIFACTS: bucket,
    BUDGET: {
      idFromName: () => 'global',
      get: () => ({ fetch: async () => new Response() }),
    },
  };
  const restart = () => new TurboCacheBudget({ storage }, env, now);
  let object = restart();
  const call = (path: string, body?: unknown) =>
    object.fetch(
      new Request(`https://budget${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    );
  return {
    bucket,
    storage,
    env,
    call,
    restart: () => {
      object = restart();
    },
  };
}

const reservation = (runId: number) => ({
  operation: 'class-a',
  count: 1,
  bytes: 5,
  family: 'type-check',
  runId,
});

describe('transactional budget authority', () => {
  it('keeps the stop and counters when an unknown legacy PUT commits after trip, including restart', async () => {
    const f = fixture();
    const older = emptyState(now());
    await f.bucket.put(BUDGET_KEY, JSON.stringify(older));
    await f.storage.put(BUDGET_STORAGE_KEY, older);
    expect(
      await (await f.call('/admit', reservation(1000))).json()
    ).toMatchObject({
      allowed: true,
    });

    const original = f.bucket.put.bind(f.bucket);
    let delayedCommit: (() => Promise<unknown>) | undefined;
    vi.spyOn(f.bucket, 'put').mockImplementationOnce(async (...args) => {
      delayedCommit = () => original(...args);
      throw new Error('response lost while write remains in flight');
    });
    await expect(
      f.bucket.put(BUDGET_KEY, JSON.stringify(older))
    ).rejects.toThrow('in flight');
    expect((await f.call('/fence', { action: 'trip' })).status).toBe(200);
    expect(delayedCommit).toBeDefined();
    await delayedCommit?.();
    for (let i = 0; i < 2; i++) {
      f.restart();
      expect(await (await f.call('/state')).json()).toMatchObject({
        dailyClassA: 1,
        dailyWriteBytes: 5,
        fence: { tripped: true },
      });
      expect(
        await (await f.call('/admit', reservation(1000))).json()
      ).toMatchObject({
        allowed: false,
        reason: 'fenced',
      });
    }
  });

  it('admits a burst of 600 runs without any R2 control writes even when they would return 429', async () => {
    const f = fixture();
    await f.storage.put(BUDGET_STORAGE_KEY, emptyState(now()));
    const puts = vi
      .spyOn(f.bucket, 'put')
      .mockRejectedValue(new Error('429 Too Many Requests'));
    const responses = await Promise.all(
      Array.from({ length: 600 }, (_, index) =>
        f.call('/admit', reservation(index + 1))
      )
    );
    for (const response of responses)
      expect(await response.json()).toMatchObject({ allowed: true });
    expect(puts).not.toHaveBeenCalled();
    expect(f.bucket.controlOps).toEqual({ get: 0, put: 0 });
    f.restart();
    expect(await (await f.call('/state')).json()).toMatchObject({
      dailyClassA: 600,
      dailyWriteBytes: 3000,
    });
    expect((await f.call('/fence', { action: 'trip' })).status).toBe(200);
    expect(
      await (await f.call('/admit', reservation(1000))).json()
    ).toMatchObject({
      allowed: false,
      reason: 'fenced',
    });
  });

  it('preserves established charges without ever reading legacy state', async () => {
    const f = fixture();
    await f.bucket.put(BUDGET_KEY, JSON.stringify(emptyState(now())));
    await f.storage.put(BUDGET_STORAGE_KEY, {
      ...emptyState(now()),
      dailyClassA: 99,
      monthlyClassA: 99,
    });
    expect((await f.call('/fence', { action: 'trip' })).status).toBe(200);
    vi.spyOn(f.bucket, 'get').mockRejectedValue(new Error('R2 unavailable'));
    const expectedSha256 = (await f.call('/state')).headers.get(
      'x-budget-snapshot-sha256'
    );
    expect(
      (await f.call('/fence', { action: 'reset', expectedSha256 })).status
    ).toBe(200);
    expect(f.bucket.controlOps.get).toBe(0);
    expect(f.bucket.get).not.toHaveBeenCalled();
    expect(await (await f.call('/state')).json()).toMatchObject({
      dailyClassA: 99,
      monthlyClassA: 99,
    });
  });

  it('does not initialize or admit when the legacy read is unresolved', async () => {
    const f = fixture();
    vi.spyOn(f.bucket, 'get').mockRejectedValue(new Error('unavailable'));
    expect((await f.call('/fence', { action: 'reset' })).status).toBe(503);
    expect((await f.call('/admit', reservation(1000))).status).toBe(503);
    expect(f.storage.values.size).toBe(0);
    expect(f.bucket.get).not.toHaveBeenCalled();
  });
});
