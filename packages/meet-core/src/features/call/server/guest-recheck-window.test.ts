import { beforeEach, expect, it, vi } from 'vitest';
import {
  clearMeetGuestRecheckWindow,
  MEET_GUEST_NETWORK_BUDGET_LIMIT,
  MEET_GUEST_RECHECK_WINDOW_MS,
  MEET_GUEST_SESSION_CACHE_LIMIT,
  readMeetGuestNetworkFacts,
} from './guest-recheck-window';

const allowed = { trust: null, networkAllowed: true };

beforeEach(() => clearMeetGuestRecheckWindow());

function read(
  sessionKey: string,
  networkSubject: string,
  load: () => Promise<typeof allowed>,
  now = () => 1_000
) {
  return readMeetGuestNetworkFacts({ sessionKey, networkSubject, load, now });
}

it('shares one pending lookup per network across sessions until the window ends', async () => {
  const load = vi.fn(async () => allowed);
  await Promise.all(
    Array.from({ length: 5 }, (_, index) => read(`s${index}`, 'net', load))
  );
  expect(load).toHaveBeenCalledTimes(1);
  await read('s0', 'net', load, () => 1_000 + MEET_GUEST_RECHECK_WINDOW_MS);
  expect(load).toHaveBeenCalledTimes(2);
});

it('keeps a failed lookup as a refusal for the window', async () => {
  const load = vi.fn().mockRejectedValue(new Error('down'));
  await expect(read('a', 'net', load)).resolves.toEqual({
    trust: null,
    networkAllowed: false,
  });
  await read('b', 'net', load);
  expect(load).toHaveBeenCalledTimes(1);
});

it('evicts the least recently used session, never the budget', async () => {
  const load = vi.fn(async () => allowed);
  await read('first', 'net', load);
  await read('second', 'other', load);
  // A hit refreshes `first`, so the overflow evicts `second` first.
  await read('first', 'net', load);
  for (let index = 0; index < MEET_GUEST_SESSION_CACHE_LIMIT - 1; index++)
    await read(`junk-${index}`, 'net', load);
  await read('second', 'other', load);
  await read('first', 'net', load);
  expect(load).toHaveBeenCalledTimes(2);
});

it('refuses a new network without a lookup when every budget slot is live', async () => {
  const load = vi.fn(async () => allowed);
  for (let index = 0; index < MEET_GUEST_NETWORK_BUDGET_LIMIT; index++)
    await read(`s${index}`, `net-${index}`, load);
  await expect(read('late', 'late-net', load)).resolves.toEqual({
    trust: null,
    networkAllowed: false,
  });
  expect(load).toHaveBeenCalledTimes(MEET_GUEST_NETWORK_BUDGET_LIMIT);
  // Expired slots free up again.
  await expect(
    read('late', 'late-net', load, () => 1_000 + MEET_GUEST_RECHECK_WINDOW_MS)
  ).resolves.toEqual(allowed);
});
