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

it.each([
  ['a guest', { identity: person(null) }],
  ['a visitor', { identity: null }],
])('ends only the Colab session of %s', async (_, session) => {
  expect(await logout(session)).toBe('/');
  expect(calls.central).not.toHaveBeenCalled();
  expect(calls.colab).toHaveBeenCalledOnce();
});
