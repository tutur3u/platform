import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const syncAccount = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/ui/custom/experimental-ui-sync', () => ({
  ExperimentalUiSync: ({ account }: { account?: boolean }) => {
    syncAccount(account);
    return null;
  },
}));
vi.mock('@tuturuuu/satellite/command-launcher', () => ({
  GlobalCommandLauncher: () => null,
}));

const { ClientProviders } = await import('./client-providers');

afterEach(() => {
  cleanup();
  syncAccount.mockClear();
});

// Signed out, `/api/v1/users/me/configs/*` only answers 401, so the account
// half of the appearance sync must stay off.
describe('ClientProviders appearance sync', () => {
  it('skips the account configs when no one is signed in', () => {
    render(<ClientProviders>page</ClientProviders>);

    expect(syncAccount).toHaveBeenCalled();
    expect(syncAccount).toHaveBeenLastCalledWith(false);
  });

  it('reads the account configs for a signed-in actor', () => {
    render(<ClientProviders actorId="user-1">page</ClientProviders>);

    expect(syncAccount).toHaveBeenLastCalledWith(true);
  });
});
