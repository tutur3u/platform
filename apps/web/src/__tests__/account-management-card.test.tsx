// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountManagementCard } from '@/components/settings/account/account-management-card';

const mocks = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  logoutAll: vi.fn(),
  error: vi.fn(),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@/components/account-switcher', () => ({
  AddAccountButton: () => null,
}));
vi.mock('@/components/settings/account/remove-account-dialog', () => ({
  RemoveAccountDialog: () => null,
}));
vi.mock('@/context/account-switcher-context', () => ({
  useAccountSwitcher: () => ({
    accounts: [
      { id: 'fixture-target', email: 'target@example.test', metadata: {} },
    ],
    activeAccountId: 'fixture-active',
    isLoading: false,
    switchAccount: mocks.switchAccount,
    logoutAll: mocks.logoutAll,
    refreshAccounts: vi.fn(),
  }),
}));

describe('Accounts settings switching', () => {
  beforeEach(() => vi.clearAllMocks());

  it('confirms a fresh request on retry and leaves the account card available', async () => {
    mocks.logoutAll
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);
    render(<AccountManagementCard />);
    const name = 'account_switcher.logout_all';
    fireEvent.click(screen.getByRole('button', { name }));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(
      dialog.getByText('account_switcher.logout_all_confirm')
    ).toBeTruthy();
    expect(mocks.logoutAll).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name }));
    expect((await dialog.findByRole('alert')).textContent).toBe(
      'account_switcher.logout_all_error'
    );
    expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    fireEvent.click(
      dialog.getByRole('button', { name: 'account_switcher.logout_all_retry' })
    );
    expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole('button', { name }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mocks.logoutAll).toHaveBeenCalledTimes(2);
    expect(
      screen.getByRole('button', { name: 'account_switcher.switch' })
    ).toBeTruthy();
  });

  it.each(['returned failure', 'rejected request'])(
    'recovers from %s',
    async (mode) => {
      if (mode === 'returned failure') {
        mocks.switchAccount.mockResolvedValue({
          success: false,
          error: 'Session expired',
        });
      } else {
        mocks.switchAccount.mockRejectedValue(new Error('Session expired'));
      }
      render(<AccountManagementCard />);
      const button = screen.getByRole('button', {
        name: 'account_switcher.switch',
      });
      fireEvent.click(button);
      await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith(
          'account_switcher.switch_account_error',
          { description: 'Session expired' }
        )
      );
      await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
      expect(button.querySelector('.animate-spin')).toBeNull();
    }
  );
});
