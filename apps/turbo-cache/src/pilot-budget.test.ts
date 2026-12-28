import { expect, it } from 'vitest';
import { emptyState, type BudgetState } from './budget';
import { BUDGET_STORAGE_KEY, TurboCacheBudget } from './budget-object';
import { PILOT_USAGE } from './pilot-budget';
import { FakeStorage, FakeBucket, createBudgetNamespace } from './test-fakes';
import type { Env } from './config';

async function fixture(usage: unknown) {
  const storage = new FakeStorage();
  let now = new Date('2026-12-31T23:59:59Z');
  const clock = () => now;
  await storage.put(BUDGET_STORAGE_KEY, emptyState(now));
  await storage.put(PILOT_USAGE, usage);
  const env: Env = {
    ARTIFACTS: new FakeBucket(clock),
    BUDGET: createBudgetNamespace(storage, () => env, clock).namespace,
  };
  async function send(slot: string, bytes = 0) {
    const object = new TurboCacheBudget({ storage }, env, clock);
    const response = await object.fetch(
      new Request('https://budget/admit', {
        method: 'POST',
        body: JSON.stringify({
          slot,
          operation: bytes ? 'class-a' : 'class-b',
          count: 1,
          bytes,
        }),
      })
    );
    return response.json();
  }
  return {
    send,
    storage,
    advance: () => {
      now = new Date('2027-01-01T00:00:01Z');
    },
  };
}
it('counts retries and persists the stop through restart and month rollover', async () => {
  const { storage, send, advance } = await fixture({
    requests: 998,
    writes: 0,
    bytes: 0,
  });
  expect(await send('0', 4)).toEqual({ allowed: true });
  expect(await send('0', 4)).toEqual({ allowed: false, reason: 'duplicate' });
  expect(await storage.get(PILOT_USAGE)).toEqual({
    requests: 1000,
    writes: 1,
    bytes: 4,
  });
  expect(await send('1')).toEqual({ allowed: false, reason: 'fenced' });
  advance();
  expect(await send('2')).toEqual({ allowed: false, reason: 'fenced' });
  expect(
    (await storage.get<BudgetState>(BUDGET_STORAGE_KEY))?.fence.reason
  ).toBe('pilot-budget');
});
it('serializes concurrent requests for the last allowance', async () => {
  const { send } = await fixture({ requests: 999, writes: 0, bytes: 0 });
  expect(await Promise.all([send('1'), send('2')])).toEqual([
    { allowed: true },
    { allowed: false, reason: 'fenced' },
  ]);
});
it.each([
  { requests: 50, writes: 50, bytes: 50 },
  { requests: 30, writes: 30, bytes: 2 * 1024 ** 3 - 1 },
  { requests: -1, writes: 0, bytes: 0 },
  null,
])('stops both methods on exhausted or corrupt state %j', async (usage) => {
  const { send } = await fixture(usage);
  expect(await send('0', 2)).toEqual({ allowed: false, reason: 'fenced' });
  expect(await send('0')).toEqual({ allowed: false, reason: 'fenced' });
});

it.each(['class-a-0', 'class-b-49'])(
  'rejects missing counters alongside old marker %s',
  async (marker) => {
    const { send, storage } = await fixture(undefined);
    storage.values.delete(PILOT_USAGE);
    await storage.put('pilot-v1-' + marker, true);
    expect(await send('4', 5)).toEqual({ allowed: false, reason: 'fenced' });
    expect(await send('5')).toEqual({ allowed: false, reason: 'fenced' });
    expect(await storage.get(PILOT_USAGE)).toBeUndefined();
    expect(await storage.get('pilot-v1-' + marker)).toBe(true);
  }
);
