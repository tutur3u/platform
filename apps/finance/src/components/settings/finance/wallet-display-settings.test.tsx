// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FINANCE_SHOW_WALLET_CREDIT_LIMIT_CONFIG_ID } from '@tuturuuu/ui/finance/wallets/wallet-credit-limit-line';
import WalletDisplaySettings from './wallet-display-settings';

const mocks = vi.hoisted(() => ({
  configCall: vi.fn(),
  setValue: vi.fn(),
  value: false,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/hooks/use-user-config', () => ({
  useUserBooleanConfig: (configId: string, defaultValue: boolean) => {
    mocks.configCall(configId, defaultValue);
    return {
      isLoading: false,
      isPending: false,
      setValue: mocks.setValue,
      value: mocks.value,
    };
  },
}));

describe('WalletDisplaySettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.value = false;
  });

  afterEach(() => {
    cleanup();
  });

  it('reads the per-user credit limit preference, off by default', () => {
    render(<WalletDisplaySettings />);

    expect(mocks.configCall).toHaveBeenCalledWith(
      FINANCE_SHOW_WALLET_CREDIT_LIMIT_CONFIG_ID,
      false
    );
    expect(
      screen
        .getByRole('switch', { name: 'show_wallet_credit_limit' })
        .getAttribute('aria-checked')
    ).toBe('false');
  });

  it('turns the credit limit line on and off', () => {
    const { rerender } = render(<WalletDisplaySettings />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'show_wallet_credit_limit' })
    );
    expect(mocks.setValue).toHaveBeenLastCalledWith(true);

    mocks.value = true;
    rerender(<WalletDisplaySettings />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'show_wallet_credit_limit' })
    );
    expect(mocks.setValue).toHaveBeenLastCalledWith(false);
  });
});
