import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './auth';
import type { BudgetState } from './budget';
import { BUDGET_STORAGE_KEY as key, TurboCacheBudget } from './budget-object';
import { FakeBucket, FakeStorage, createBudgetNamespace } from './test-fakes';
import type { Env } from './config';

const today = '2026-02-28';
const active: BudgetState = {
  day: today,
  month: '2026-02',
  dailyClassA: 3,
  dailyClassB: 4,
  dailyWriteBytes: 500,
  monthlyClassA: 7,
  fence: { tripped: false },
};
const operator = {
  tripped: true,
  reason: 'operator',
  at: today + 'T10:00:00.000Z',
};
const stopped = { ...active, fence: operator };

async function fixture(seed?: unknown) {
  let now = new Date(today + 'T12:00:00.000Z');
  const storage = new FakeStorage();
  if (seed !== undefined) {
    await storage.put(key, seed);
    await storage.put('entry-v1-type-check', { reserved: 1, latest: 1 });
  }
  let run = 1;
  const bucket = new FakeBucket(() => now);
  const env: Env = {
    ARTIFACTS: bucket,
    BUDGET: createBudgetNamespace(
      storage,
      () => env,
      () => now
    ).namespace,
    TURBO_CACHE_MONTHLY_CLASS_A_FENCE: '10',
  };
  const call = (path: string, body?: unknown) =>
    new TurboCacheBudget({ storage }, env, () => now).fetch(
      new Request(
        'https://budget/' + path,
        body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
      )
    );
  return {
    storage,
    bucket,
    at: (iso: string) => {
      now = new Date(iso);
    },
    state: () => call('state'),
    stored: () => storage.get(key),
    fence: (action: 'reset' | 'trip', expectedSha256?: string) =>
      call('fence', { action, expectedSha256 }),
    admit: (operation = 'class-b', bytes = 0) =>
      call('admit', {
        operation,
        count: 1,
        bytes: operation === 'class-a' ? Math.max(bytes, 1) : bytes,
        family: 'type-check',
        runId: ++run,
      }),
  };
}

// Encode the independently retained BEFORE image, including the approval day.
function expected(s: BudgetState, day = today) {
  return sha256Hex(
    JSON.stringify([
      day,
      s.day,
      s.month,
      s.dailyClassA,
      s.dailyClassB,
      s.dailyWriteBytes,
      s.monthlyClassA,
      s.fence.tripped,
      s.fence.reason ?? null,
      s.fence.at ?? null,
    ])
  );
}

describe('fence safety', () => {
  for (const action of ['trip', 'reset'] as const) {
    it('D1 ' + action + ' never manufactures a missing budget', async () => {
      const f = await fixture();
      const response = await f.fence(action);
      expect(response.status).toBe(503);
      expect(await f.stored()).toBeUndefined();
      expect(f.bucket.controlOps.get).toBe(0);
    });
    it(
      'D2 ' +
        action +
        ' never imports legacy usage into absent durable storage',
      async () => {
        const f = await fixture();
        await f.bucket.put('_control/budget-v1', JSON.stringify(stopped));
        expect((await f.fence(action, await expected(stopped))).status).toBe(
          503
        );
        expect(await f.stored()).toBeUndefined();
        expect(f.bucket.controlOps.get).toBe(0);
        expect((await f.admit()).status).toBe(503);
      }
    );
  }
  it('D3 monthly exhaustion blocks reset, class B and bytes in the same month', async () => {
    const s = {
      ...stopped,
      monthlyClassA: 10,
      fence: { ...operator, reason: 'monthly-class-a' },
    };
    const f = await fixture(s);
    const response = await f.fence('reset', await expected(s));
    expect(await (await f.admit()).json()).toMatchObject({ allowed: false });
    expect(await (await f.admit('class-b')).json()).toMatchObject({
      allowed: false,
    });
    expect(response.status).toBe(409);
    expect(await f.stored()).toEqual(s);
  });
  it('D3 trip preserves an existing independent stop and reset cannot release it', async () => {
    const s = { ...stopped, fence: { ...operator, reason: 'legacy' } };
    const f = await fixture(s);
    expect(await (await f.fence('trip')).json()).toEqual(s);
    expect((await f.fence('reset', await expected(s))).status).toBe(409);
    expect(await f.stored()).toEqual(s);
  });
  it('D3 class B stays denied when monthly usage equals the limit without a fence', async () => {
    const s = { ...active, monthlyClassA: 10 };
    const f = await fixture(s);
    expect(await (await f.admit()).json()).toMatchObject({ allowed: false });
    expect(await f.stored()).toEqual(s);
  });
  it('D3 an exhausted operator stop cannot be resumed', async () => {
    const s = { ...stopped, monthlyClassA: 10 };
    const f = await fixture(s);
    expect((await f.fence('reset', await expected(s))).status).toBe(409);
    expect(await f.stored()).toEqual(s);
  });
  it('D4 future persisted usage never rolls backwards on admission', async () => {
    const s = { ...active, day: '2026-03-01', month: '2026-03' };
    const f = await fixture(s);
    expect((await f.admit('class-a', 100)).status).toBe(503);
    expect(await f.stored()).toEqual(s);
    expect((await f.state()).status).toBe(503);
  });
  it('D4 future legacy usage is never read or imported', async () => {
    const f = await fixture();
    await f.bucket.put(
      '_control/budget-v1',
      JSON.stringify({ ...active, day: '2026-03-01', month: '2026-03' })
    );
    expect((await f.fence('trip')).status).toBe(503);
    expect(await f.stored()).toBeUndefined();
    expect(f.bucket.controlOps.get).toBe(0);
  });
  it('D4 invalid calendar dates cannot roll to zero', async () => {
    const s = { ...active, day: '2026-02-29' };
    const f = await fixture(s);
    f.at('2026-03-01T12:00:00.000Z');
    expect((await f.state()).status).toBe(503);
    expect((await f.fence('trip')).status).toBe(503);
    expect(await f.stored()).toEqual(s);
  });
  it('D4 future fence timestamps cannot be cleared', async () => {
    const s = {
      ...stopped,
      fence: { ...operator, at: today + 'T12:00:00.001Z' },
    };
    const f = await fixture(s);
    expect((await f.fence('reset', await expected(s))).status).toBe(503);
    expect(await f.stored()).toEqual(s);
  });
  it('trips despite stale or malformed reset metadata and preserves usage', async () => {
    for (const digest of ['0'.repeat(64), 'invalid']) {
      const f = await fixture(active);
      expect((await f.fence('trip', digest)).status).toBe(200);
      const after = {
        ...active,
        fence: { ...operator, at: today + 'T12:00:00.000Z' },
      };
      expect(await f.stored()).toEqual(after);
      expect((await f.fence('reset', digest)).status).toBe(
        digest.length === 64 ? 409 : 400
      );
      expect(await f.stored()).toEqual(after);
    }
  });
  it('blocks spending and preserves future state on an emergency stop', async () => {
    const f = await fixture(active);
    f.at('2026-02-27T12:00:00.000Z');
    expect((await f.fence('trip')).status).toBe(503);
    expect((await f.state()).status).toBe(503);
    expect((await f.admit()).status).toBe(503);
    expect(await f.stored()).toEqual(active);
  });
  it('D5 reset without an expected snapshot never resumes', async () => {
    const f = await fixture(stopped);
    expect((await f.fence('reset')).status).toBe(400);
    expect(await f.stored()).toEqual(stopped);
  });
  it('D5 reset compares inside the transaction and preserves a concurrent charge', async () => {
    const f = await fixture(stopped);
    const charged = { ...stopped, dailyClassB: 5 };
    const tx = f.storage.transaction.bind(f.storage);
    vi.spyOn(f.storage, 'transaction').mockImplementationOnce(
      async (callback) => {
        await f.storage.put(key, charged);
        return tx(callback);
      }
    );
    expect((await f.fence('reset', await expected(stopped))).status).toBe(409);
    expect(await f.stored()).toEqual(charged);
  });
  it('D5 at most one concurrent reset can consume an approval', async () => {
    const f = await fixture(stopped);
    const approval = await expected(stopped);
    const responses = await Promise.all([
      f.fence('reset', approval),
      f.fence('reset', approval),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await f.stored()).toEqual(active);
  });
  it('D5 a prior UTC day approval cannot resume even when state stayed identical', async () => {
    const f = await fixture(stopped);
    f.at('2026-03-01T00:00:00.000Z');
    expect((await f.fence('reset', await expected(stopped))).status).toBe(409);
    expect(await f.stored()).toEqual(stopped);
  });
});

describe('snapshot integrity', () => {
  it('returns the digest of the persisted image and refuses altered expectations on reset', async () => {
    const f = await fixture(active);
    const response = await f.state();
    const approval = await expected(active);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-budget-snapshot-sha256')).toBe(approval);
    expect((await f.fence('reset', 'bad')).status).toBe(400);
    expect((await f.fence('reset', await expected(stopped))).status).toBe(409);
    expect((await f.fence('reset', approval)).status).toBe(409);
    expect(await f.stored()).toEqual(active);
    expect((await f.fence('trip', approval)).status).toBe(200);
    expect(await f.stored()).toMatchObject({
      ...active,
      fence: { tripped: true, reason: 'operator' },
    });
  });

  it('does not replay an old approval after an identical same-instant re-trip', async () => {
    const f = await fixture(stopped);
    f.at(operator.at);
    const old = await expected(stopped);
    expect((await f.fence('reset', old)).status).toBe(200);
    expect((await f.fence('trip')).status).toBe(200);
    expect(await f.stored()).toEqual(stopped);
    expect((await f.fence('reset', old)).status).toBe(409);
    const next = (await f.state()).headers.get('x-budget-snapshot-sha256');
    expect(next).toMatch(/^[a-f0-9]{64}$/);
    expect(next).not.toBe(old);
    expect((await f.fence('reset', next ?? '')).status).toBe(200);
    expect(await f.stored()).toEqual(active);
  });

  it('rolls back both writes when the resume transaction aborts', async () => {
    const f = await fixture(stopped);
    const before = new Map(f.storage.values);
    const writes = f.storage.put.bind(f.storage);
    vi.spyOn(f.storage, 'put').mockImplementation(async (k, v) => {
      if (k === key) throw new Error('storage unavailable');
      await writes(k, v);
    });
    expect((await f.fence('reset', await expected(stopped))).status).toBe(503);
    expect(f.storage.values).toEqual(before);
  });

  it('binds every persisted counter, including those hidden by rollover', async () => {
    const day = '2026-03-01';
    for (const counter of [
      'dailyClassA',
      'dailyClassB',
      'dailyWriteBytes',
      'monthlyClassA',
    ] as const) {
      const changed = { ...stopped, [counter]: stopped[counter] + 1 };
      const f = await fixture(changed);
      f.at(day + 'T01:00:00.000Z');
      const response = await f.state();
      expect(response.headers.get('x-budget-snapshot-sha256')).toBe(
        await expected(changed, day)
      );
      expect(await response.json()).toMatchObject({
        dailyClassA: 0,
        dailyClassB: 0,
        dailyWriteBytes: 0,
        monthlyClassA: 0,
      });
      expect(
        (await f.fence('reset', await expected(stopped, day))).status
      ).toBe(409);
      expect(await f.stored()).toEqual(changed);
    }
  });

  it('ignores malformed and oversized legacy snapshots on both actions', async () => {
    for (const action of ['trip', 'reset'] as const) {
      for (const legacy of ['{', 'x'.repeat(4100)]) {
        const f = await fixture();
        await f.bucket.put('_control/budget-v1', legacy);
        expect((await f.fence(action, await expected(stopped))).status).toBe(
          503
        );
        expect(f.bucket.controlOps.get).toBe(0);
        expect(f.storage.values.size).toBe(0);
      }
    }
  });

  it('rejects malformed state before admission, trip, reset or read can roll it', async () => {
    for (const malformed of [
      null,
      { month: '2026-01' },
      { day: '2026-02-30' },
      { day: '2026-02-27' },
      { dailyClassB: -1 },
      { monthlyClassA: 1 },
      { dailyWriteBytes: Number.MAX_SAFE_INTEGER + 1 },
      { dailyClassA: 0.25 },
      { extra: 0 },
      { fence: { tripped: true, reason: 'operator' } },
      { fence: { ...operator, at: 'bad' } },
      { fence: { ...operator, reason: ' ' } },
      { fence: { ...operator, tripped: false } },
      { fence: { ...operator, extra: 0 } },
    ]) {
      const seed = malformed === null ? null : { ...stopped, ...malformed };
      const f = await fixture(seed);
      expect((await f.state()).status).toBe(503);
      expect((await f.admit()).status).toBe(503);
      expect((await f.fence('trip')).status).toBe(503);
      expect((await f.fence('reset', await expected(stopped))).status).toBe(
        503
      );
      expect(await f.stored()).toEqual(seed);
    }
  });

  it('does not allow clock regression to erase same-month charges', async () => {
    const f = await fixture(active);
    f.at('2026-02-27T23:59:59.999Z');
    expect((await f.fence('trip')).status).toBe(503);
    expect((await f.admit()).status).toBe(503);
    expect(await f.stored()).toEqual(active);
  });
});

describe('approval integrity', () => {
  it('checks the fence time as well as usage on resume', async () => {
    const current = {
      ...stopped,
      fence: { ...operator, at: today + 'T11:00:00.000Z' },
    };
    const f = await fixture(current);
    expect((await f.fence('reset', await expected(stopped))).status).toBe(409);
    expect(await f.stored()).toEqual(current);
    expect((await f.fence('reset', await expected(current))).status).toBe(200);
    expect(await f.stored()).toEqual(active);
  });

  it('keeps emergency trip available even when the approval revision is malformed', async () => {
    const f = await fixture(active);
    await f.storage.put('budget-v2-resumes', -1);
    expect((await f.state()).status).toBe(503);
    expect((await f.fence('trip')).status).toBe(200);
    const prior = {
      ...active,
      fence: { ...operator, at: today + 'T12:00:00.000Z' },
    };
    expect(await f.stored()).toEqual(prior);
    expect((await f.fence('reset', await expected(prior))).status).toBe(503);
    expect(await f.stored()).toEqual(prior);
  });
});

describe('monthly artifact operations', () => {
  it('shares one allowance across reads and writes, rolls over and keeps the operator stop', async () => {
    const f = await fixture(active);
    await f.storage.put('snapshot-operations-v1', {
      month: active.month,
      count: 19999,
    });
    const outcomes = await Promise.all([f.admit('class-a', 1), f.admit()]);
    expect(await outcomes[0].json()).toMatchObject({ allowed: true });
    expect(await outcomes[1].json()).toEqual({
      allowed: false,
      reason: 'monthly-operations',
    });
    f.at('2026-03-01T00:00:00.000Z');
    expect(await (await f.admit()).json()).toMatchObject({ allowed: true });
    expect(await f.storage.get('snapshot-operations-v1')).toEqual({
      month: '2026-03',
      count: 1,
    });
    await f.fence('trip');
    f.at('2026-04-01T00:00:00.000Z');
    expect(await (await f.admit()).json()).toEqual({
      allowed: false,
      reason: 'fenced',
    });
  });
  it('preserves charges at rollout and refuses invalid or future counters', async () => {
    const f = await fixture(active);
    await f.admit();
    expect(await f.storage.get('snapshot-operations-v1')).toEqual({
      month: active.month,
      count: 12,
    });
    for (const value of [
      { month: '2026-03', count: 0 },
      { month: active.month, count: -1 },
      null,
    ]) {
      await f.storage.put('snapshot-operations-v1', value);
      expect((await f.admit()).status).toBe(503);
      expect(await f.storage.get('snapshot-operations-v1')).toEqual(value);
    }
  });
});

it('reserves earlier December usage and refuses the operation above the limit', async () => {
  const f = await fixture(active);
  f.at('2026-12-27T00:00:00.000Z');
  await f.admit();
  expect(await f.storage.get('snapshot-operations-v1')).toEqual({
    month: '2026-12',
    count: 10001,
  });
  await f.storage.put('snapshot-operations-v1', {
    month: '2026-12',
    count: 19999,
  });
  expect(await (await f.admit()).json()).toMatchObject({ allowed: true });
  expect(await (await f.admit()).json()).toMatchObject({
    allowed: false,
    reason: 'monthly-operations',
  });
  f.at('2027-01-01T00:00:00.000Z');
  expect(await (await f.admit()).json()).toMatchObject({ allowed: true });
});
