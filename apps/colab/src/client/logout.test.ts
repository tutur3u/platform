import type { Identity } from '@tuturuuu/multiplayer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  central: vi.fn(),
  colab: vi.fn(),
  toast: vi.fn(),
  open: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  logoutCurrentWebAccountWithInternalApi: calls.central,
}));
vi.mock('@tuturuuu/internal-api/colab', () => ({ colabRequest: calls.colab }));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: calls.toast } }));

import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';
import { logout, logoutAndLeave } from './logout';

const person = (email: string | null): Identity => ({
  id: 'synthetic',
  name: 'Synthetic',
  email,
  expires: 1,
});

beforeEach(() => {
  calls.central.mockReset().mockResolvedValue({ success: true });
  calls.colab.mockReset().mockResolvedValue({ ok: true });
  calls.toast.mockReset();
  calls.open.mockReset();
  vi.stubGlobal('location', { assign: calls.open });
});
afterEach(() => vi.unstubAllGlobals());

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

it('opens the next page without a message when log out works', async () => {
  await logoutAndLeave({ identity: person(null) }, en);
  expect(calls.open).toHaveBeenCalledExactlyOnceWith('/');
  expect(calls.toast).not.toHaveBeenCalled();
});

it.each([
  ['English', en],
  ['Vietnamese', vietnamese],
])('says in %s that log out failed and can try again', async (_, copy) => {
  const session = { identity: person('synthetic@example.test') };
  calls.colab.mockRejectedValue(new Error('synthetic'));
  await logoutAndLeave(session, copy);
  expect(calls.open).not.toHaveBeenCalled();
  expect(calls.toast).toHaveBeenCalledExactlyOnceWith(
    copy.logoutFailed,
    expect.objectContaining({
      action: expect.objectContaining({ label: copy.retry }),
    })
  );

  calls.toast.mock.calls[0]?.[1].action.onClick();
  await vi.waitFor(() => expect(calls.toast).toHaveBeenCalledTimes(2));
  expect(calls.open).not.toHaveBeenCalled();

  calls.colab.mockResolvedValue({ ok: true });
  calls.toast.mock.calls[1]?.[1].action.onClick();
  await vi.waitFor(() =>
    expect(calls.open).toHaveBeenCalledExactlyOnceWith(
      'https://tuturuuu.com/logout?from=Colab'
    )
  );
  // Asking again would log out the next account stored in the browser.
  expect(calls.central).toHaveBeenCalledOnce();
  expect(calls.colab).toHaveBeenCalledTimes(3);
  expect(calls.toast).toHaveBeenCalledTimes(2);
});
