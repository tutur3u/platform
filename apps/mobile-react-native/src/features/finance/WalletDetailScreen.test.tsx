import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletDetailScreen } from './WalletDetailScreen';
import type { FinanceTransaction, FinanceWallet } from './types';

const wallet: FinanceWallet = {
  id: 'w-1',
  name: 'Main Card',
  type: 'CREDIT',
  currency: 'USD',
  balance: '-420.00',
  creditLimit: '5000.00',
};

const transactions: FinanceTransaction[] = [
  {
    id: 'tx-10',
    walletId: 'w-1',
    walletName: 'Main Card',
    currency: 'USD',
    amount: '-45.00',
    kind: 'expense',
    categoryName: 'Groceries',
    takenAtLabel: 'Dec 25',
    dateGroupKey: '2026-12-25',
    dateGroupLabel: 'Dec 25, 2026',
    reportOptIn: true,
  },
];

describe('WalletDetailScreen', () => {
  test('renders balance, credit limit, transactions, and invokes callbacks', async () => {
    const onOpenTransaction = jest.fn();
    const onEditWallet = jest.fn();
    const onCreateTransfer = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WalletDetailScreen
          status="ready"
          wallet={wallet}
          workspaceCurrency="USD"
          periodLabel="December 2026"
          flowTotals={{ income: '0', expense: '45.00', currency: 'USD' }}
          transactions={transactions}
          showAmounts
          onToggleAmounts={jest.fn()}
          onEditWallet={onEditWallet}
          onCreateTransfer={onCreateTransfer}
          onOpenTransaction={onOpenTransaction}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Main Card')).toBeOnTheScreen();
    expect(screen.getByText('\u2212$420.00')).toBeOnTheScreen();
    expect(screen.getAllByText('\u2212$45.00').length).toBeGreaterThanOrEqual(
      2
    );
    expect(screen.getByText('Credit limit: $5,000.00')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-tx-tx-10'));
    expect(onOpenTransaction).toHaveBeenCalledWith(transactions[0]);

    await fireEvent.press(screen.getByTestId('wallet-detail-edit'));
    expect(onEditWallet).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('wallet-detail-transfer'));
    expect(onCreateTransfer).toHaveBeenCalledTimes(1);
  });

  test('keeps saved wallet details visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <WalletDetailScreen
          status="ready"
          offline
          wallet={wallet}
          workspaceCurrency="USD"
          periodLabel="December 2026"
          transactions={transactions}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenTransaction={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Groceries')).toBeOnTheScreen();
  });
});
