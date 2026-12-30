import { describe, expect, it, vi } from 'vitest';
import { type BudgetState, emptyState } from './budget';
import { BUDGET_STORAGE_KEY, LEGACY_BUDGET_KEY } from './budget-object';
import { ADMIN, createFixture } from './test-fakes';

const NOW = new Date('2026-12-16T00:30:00.000Z');

async function fixture() {
  const f = await createFixture({ at: NOW.toISOString(), budget: null });
  return {
    ...f,
    init: () => f.admin('budget/init', {}),
    stored: () => f.storage.values.get(BUDGET_STORAGE_KEY) as BudgetState,
  };
}

describe('budget initializer', () => {
  it('creates a fenced record from nothing and opens only by snapshot', async () => {
    const f = await fixture();
    const created = await f.init();
    expect(created.status).toBe(201);
    const state = await created.json();
    expect(state).toEqual({
      ...emptyState(NOW),
      dailyClassB: 1,
      fence: { tripped: true, reason: 'operator', at: NOW.toISOString() },
    });
    expect(f.stored()).toEqual(state);
    expect(f.bucket.controlOps).toEqual({ get: 1, put: 0 });

    // Fenced: traffic is denied and costs no R2 operation.
    const put = await f.put();
    expect(put.status).toBe(503);
    expect(put.headers.get('x-turbo-cache-denied')).toBe('fenced');
    expect(f.bucket.ops).toEqual({ get: 0, put: 0 });

    expect((await f.reset()).status).toBe(200);
    expect(f.stored().fence).toEqual({ tripped: false });
    f.restart();
    expect((await f.put()).status).toBe(201);
    expect(f.stored()).toMatchObject({
      dailyClassA: 1,
      monthlyClassA: 1,
      dailyClassB: 1,
      dailyWriteBytes: 1,
    });
  });

  it('never replaces an existing record or reads legacy state for it', async () => {
    const f = await fixture();
    const existing = { ...emptyState(NOW), dailyClassA: 7, monthlyClassA: 9 };
    await f.storage.put(BUDGET_STORAGE_KEY, existing);
    const again = await f.init();
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'budget_exists' });
    expect(f.stored()).toEqual(existing);
    expect(f.bucket.controlOps.get).toBe(0);
  });

  it('a second initialization is refused after the first', async () => {
    const f = await fixture();
    expect((await f.init()).status).toBe(201);
    const first = f.stored();
    expect((await f.init()).status).toBe(409);
    expect(f.stored()).toEqual(first);
    expect(f.bucket.controlOps.get).toBe(1);
  });

  it('racing initializers create exactly one record', async () => {
    const f = await fixture();
    const results = await Promise.all([f.init(), f.init(), f.init()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(f.stored().dailyClassB).toBe(1);
  });

  it('keeps legacy charges and adds the legacy read', async () => {
    const f = await fixture();
    const legacy = {
      ...emptyState(NOW),
      dailyClassA: 11,
      dailyClassB: 22,
      dailyWriteBytes: 33,
      monthlyClassA: 44,
    };
    await f.bucket.put(LEGACY_BUDGET_KEY, JSON.stringify(legacy));
    expect((await f.init()).status).toBe(201);
    expect(f.stored()).toEqual({
      ...legacy,
      dailyClassB: 23,
      fence: { tripped: true, reason: 'operator', at: NOW.toISOString() },
    });
  });

  it('rolls an older legacy day forward without losing the month', async () => {
    const f = await fixture();
    const legacy = {
      ...emptyState(new Date('2026-12-15T12:00:00.000Z')),
      dailyClassA: 5,
      dailyClassB: 6,
      dailyWriteBytes: 7,
      monthlyClassA: 50,
    };
    await f.bucket.put(LEGACY_BUDGET_KEY, JSON.stringify(legacy));
    expect((await f.init()).status).toBe(201);
    expect(f.stored()).toMatchObject({
      day: '2026-12-16',
      dailyClassA: 0,
      dailyClassB: 1,
      dailyWriteBytes: 0,
      monthlyClassA: 50,
    });
  });

  it('keeps a stronger legacy stop that a reset cannot open', async () => {
    const f = await fixture();
    const fence = {
      tripped: true,
      reason: 'monthly-class-a',
      at: '2026-12-15T23:00:00.000Z',
    };
    const legacy = { ...emptyState(NOW), monthlyClassA: 600_000, fence };
    await f.bucket.put(LEGACY_BUDGET_KEY, JSON.stringify(legacy));
    expect((await f.init()).status).toBe(201);
    expect(f.stored().fence).toEqual(fence);
    const reset = await f.reset();
    expect(reset.status).toBe(409);
    expect(f.stored().fence).toEqual(fence);
  });

  for (const [name, value] of [
    ['malformed', '{'],
    ['non-canonical', JSON.stringify({ ...emptyState(NOW), extra: 1 })],
    [
      'future-dated',
      JSON.stringify(emptyState(new Date('2026-12-17T00:00:00.000Z'))),
    ],
    [
      'oversized',
      JSON.stringify({ ...emptyState(NOW), pad: 'x'.repeat(5000) }),
    ],
  ] as const) {
    it(`fails closed on a ${name} legacy record`, async () => {
      const f = await fixture();
      await f.bucket.put(LEGACY_BUDGET_KEY, value);
      const refused = await f.init();
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: 'legacy_invalid' });
      expect(f.storage.values.size).toBe(0);
    });
  }

  it('fails closed when the legacy read errors', async () => {
    const f = await fixture();
    vi.spyOn(f.bucket, 'get').mockRejectedValue(new Error('unavailable'));
    const refused = await f.init();
    expect(refused.status).toBe(409);
    expect(f.storage.values.size).toBe(0);
  });

  it('requires the admin token and POST', async () => {
    const f = await fixture();
    for (const token of ['invalid', `${ADMIN}x`]) {
      const denied = await f.send(
        'https://operator.invalid/admin/budget/init',
        { method: 'POST', token }
      );
      expect(denied.status).toBe(401);
    }
    expect((await f.admin('budget/init', undefined, 'GET')).status).toBe(404);
    expect(f.storage.values.size).toBe(0);
    expect(f.bucket.controlOps.get).toBe(0);
  });

  it('never answers on a public address', async () => {
    const f = await fixture();
    for (const path of ['/admin/budget/init', '/admin/fence', '/init'])
      expect(
        (
          await f.send(`https://cache.tuturuuu.com${path}`, {
            method: 'POST',
            token: ADMIN,
          })
        ).status
      ).toBe(404);
    expect(f.storage.values.size).toBe(0);
  });
});
