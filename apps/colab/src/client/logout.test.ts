import type { Identity } from '@tuturuuu/multiplayer';
import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ central: vi.fn(), colab: vi.fn() }));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  logoutCurrentWebAccountWithInternalApi: calls.central,
}));
vi.mock('@tuturuuu/internal-api/colab', () => ({ colabRequest: calls.colab }));

import { logout } from './logout';

const person = (email: string | null): Identity => ({
  id: 'synthetic',
  name: 'Synthetic',
  email,
  expires: 1,
});

beforeEach(() => {
  calls.central.mockReset().mockResolvedValue({ success: true });
  calls.colab.mockReset().mockResolvedValue({ ok: true });
});

it.each([
  ['an account', { identity: person('synthetic@example.test') }],
  ['no answer about the session', undefined],
])('ends the central session too with %s', async (_, session) => {
  expect(await logout(session)).toBe('https://tuturuuu.com/logout?from=Colab');
  expect(calls.central).toHaveBeenCalledExactlyOnceWith({
    baseUrl: 'https://tuturuuu.com',
    signal: expect.any(AbortSignal),
  });
  expect(calls.colab).toHaveBeenCalledExactlyOnceWith('/logout', {});
});

it('still ends the Colab session when the central request fails', async () => {
  calls.central.mockRejectedValue(new Error('synthetic'));
  expect(await logout(undefined)).toBe(
    'https://tuturuuu.com/logout?from=Colab'
  );
  expect(calls.colab).toHaveBeenCalledOnce();
});

it('waits for the central request, but only up to its time limit', async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  timeout.mockReturnValue(limit.signal);
  calls.central.mockImplementation(
    ({ signal }: { signal?: AbortSignal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      })
  );
  const next = logout(undefined);
  await new Promise((resolve) => setTimeout(resolve));
  expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  expect(calls.colab).not.toHaveBeenCalled();

  limit.abort(new DOMException('synthetic', 'TimeoutError'));
  expect(await next).toBe('https://tuturuuu.com/logout?from=Colab');
  expect(calls.colab).toHaveBeenCalledExactlyOnceWith('/logout', {});
  timeout.mockRestore();
});

it.each([
  ['a guest', { identity: person(null) }],
  ['a visitor', { identity: null }],
])('ends only the Colab session of %s', async (_, session) => {
  expect(await logout(session)).toBe('/');
  expect(calls.central).not.toHaveBeenCalled();
  expect(calls.colab).toHaveBeenCalledOnce();
});
