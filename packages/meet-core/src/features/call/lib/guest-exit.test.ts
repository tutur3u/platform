import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ forget: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  forgetMeetCallGuest: f.forget,
}));

import {
  END_GUEST_SESSION_MS,
  endGuestSession,
  guestAsksAgain,
} from './guest-exit';

beforeEach(() => {
  vi.useFakeTimers();
  f.forget.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it('ends the session of the meeting it is given', async () => {
  f.forget.mockResolvedValue({ ok: true });
  await endGuestSession('room');
  expect(f.forget).toHaveBeenCalledOnce();
  expect(f.forget.mock.calls[0]?.[0]).toBe('room');
  expect(vi.getTimerCount()).toBe(0);
});

it('never fails the leave when the session cannot be ended', async () => {
  f.forget.mockRejectedValue(new Error('offline'));
  await expect(endGuestSession('room')).resolves.toBeUndefined();
});

it('drops an answer that takes too long, so it cannot sign out a rejoin', async () => {
  let signal: AbortSignal | undefined;
  f.forget.mockImplementation(
    (_id: string, options: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        signal = options.signal;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      })
  );
  const ending = endGuestSession('room');
  await vi.advanceTimersByTimeAsync(END_GUEST_SESSION_MS - 1);
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal?.aborted).toBe(true);
  await ending;
});

it.each([
  ['nothing is set', {}, true],
  ['guests join by themselves', { skipLobby: true }, false],
  ['admission is closed', { skipLobby: true, admissionClosed: true }, true],
  ['guests are off', { skipLobby: true, allowAnonymousGuests: false }, true],
])('knows if a guest asks again when %s', (_name, settings, asks) => {
  expect(guestAsksAgain({ allowAnonymousGuests: true, ...settings })).toBe(
    asks
  );
});
