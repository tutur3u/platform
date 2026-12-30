import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletListScreen } from './WalletListScreen';
import type { FinanceWallet } from './types';

const wallets: FinanceWallet[] = [
  {
    id: 'w-1',
    name: 'Bank VND',
    type: 'STANDARD',
    currency: 'VND',
    balance: '5000000',
  },
  {
    id: 'w-2',
    name: 'Visa Credit',
    type: 'CREDIT',
    currency: 'USD',
    balance: '-200.00',
  },
];

describe('WalletListScreen', () => {
  test('renders wallets, filters by search, opens wallet, and creates wallet', async () => {
    const onOpenWallet = jest.fn();
    const onCreateWallet = jest.fn();
    const onSearchQueryChange = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WalletListScreen
          status="ready"
          wallets={wallets}
          searchQuery=""
          onSearchQueryChange={onSearchQueryChange}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenWallet={onOpenWallet}
          onCreateWallet={onCreateWallet}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('5.000.000 \u20ab')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('wallet-row-w-1'));
    expect(onOpenWallet).toHaveBeenCalledWith(wallets[0]);

    await fireEvent.press(screen.getByTestId('wallets-create'));
    expect(onCreateWallet).toHaveBeenCalledTimes(1);

    await fireEvent.changeText(
      screen.getByPlaceholderText('Search wallets'),
      'Visa'
    );
    expect(onSearchQueryChange).toHaveBeenCalledWith('Visa');
  });

  test('keeps saved wallets visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <WalletListScreen
          status="ready"
          offline
          wallets={wallets}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenWallet={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Bank VND')).toBeOnTheScreen();
  });
});
