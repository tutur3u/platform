import { beforeEach, expect, it, vi } from 'vitest';
import {
  clearMeetGuestRecheckWindow,
  MEET_GUEST_RECHECK_WINDOW_MS,
  meetGuestRecheckKey,
  withinMeetGuestRecheckWindow,
} from './guest-recheck-window';

const key = (guestId: string, network = '203.0.113.4') =>
  meetGuestRecheckKey({
    meetingId: 'meeting',
    guestId,
    network,
    eventExpiresAt: undefined,
    userAgent: 'Safari',
  });

beforeEach(() => clearMeetGuestRecheckWindow());

it('shares one pending check across a burst and reuses it until the window ends', async () => {
  const check = vi.fn(async () => 'ok');
  const now = () => 1_000;
  const burst = await Promise.all(
    Array.from({ length: 5 }, () =>
      withinMeetGuestRecheckWindow(key('a'), check, { now })
    )
  );
  expect(burst).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  expect(check).toHaveBeenCalledTimes(1);
  await withinMeetGuestRecheckWindow(key('a'), check, {
    now: () => 1_000 + MEET_GUEST_RECHECK_WINDOW_MS,
  });
  expect(check).toHaveBeenCalledTimes(2);
});

it('asks again after a failed or unreusable check', async () => {
  const failing = vi.fn().mockRejectedValueOnce(new Error('down'));
  await expect(withinMeetGuestRecheckWindow(key('b'), failing)).rejects.toThrow(
    'down'
  );
  failing.mockResolvedValue('later');
  await expect(withinMeetGuestRecheckWindow(key('b'), failing)).resolves.toBe(
    'later'
  );
  const unavailable = vi.fn(async () => 'unavailable');
  const reusable = (value: string) => value !== 'unavailable';
  await withinMeetGuestRecheckWindow(key('c'), unavailable, { reusable });
  await withinMeetGuestRecheckWindow(key('c'), unavailable, { reusable });
  expect(unavailable).toHaveBeenCalledTimes(2);
});

it('keys each network separately', async () => {
  const check = vi.fn(async () => 'ok');
  await withinMeetGuestRecheckWindow(key('d'), check);
  await withinMeetGuestRecheckWindow(key('d', '198.51.100.9'), check);
  expect(check).toHaveBeenCalledTimes(2);
});
