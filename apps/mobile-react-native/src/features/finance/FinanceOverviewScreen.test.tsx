import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceOverviewScreen } from './FinanceOverviewScreen';
import type { FinanceTransaction, FinanceWallet } from './types';

const wallets: FinanceWallet[] = [
  {
    id: 'w-1',
    name: 'Main Cash',
    type: 'STANDARD',
    currency: 'USD',
    balance: '1250.50',
  },
];

const recent: FinanceTransaction[] = [
  {
    id: 'tx-1',
    walletId: 'w-1',
    walletName: 'Main Cash',
    currency: 'USD',
    amount: '-18.25',
    kind: 'expense',
    categoryName: 'Lunch',
    takenAtLabel: 'Dec 25, 12:30',
    dateGroupKey: '2026-12-25',
    dateGroupLabel: 'Dec 25, 2026',
    reportOptIn: true,
  },
];

describe('FinanceOverviewScreen', () => {
  test('masks amounts by default, toggles visibility, and fires exact callbacks', async () => {
    const onToggleAmounts = jest.fn();
    const onOpenWallet = jest.fn();
    const onOpenTransaction = jest.fn();
    const onOpenAllTransactions = jest.fn();
    const onCreateTransaction = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceOverviewScreen
          status="ready"
          workspaceCurrency="USD"
          totalBalance="1250.50"
          wallets={wallets}
          monthLabel="December"
          monthTotals={{ income: '3000', expense: '500.25', currency: 'USD' }}
          recentTransactions={recent}
          showAmounts={false}
          onToggleAmounts={onToggleAmounts}
          onCreateTransaction={onCreateTransaction}
          onOpenWallet={onOpenWallet}
          onOpenAllTransactions={onOpenAllTransactions}
          onOpenTransaction={onOpenTransaction}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('$1,250.50')).toBeNull();
    await fireEvent.press(screen.getByTestId('finance-toggle-amounts'));
    expect(onToggleAmounts).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceOverviewScreen
          status="ready"
          workspaceCurrency="USD"
          totalBalance="1250.50"
          wallets={wallets}
          monthLabel="December"
          monthTotals={{ income: '3000', expense: '500.25', currency: 'USD' }}
          recentTransactions={recent}
          showAmounts
          onToggleAmounts={onToggleAmounts}
          onCreateTransaction={onCreateTransaction}
          onOpenWallet={onOpenWallet}
          onOpenAllTransactions={onOpenAllTransactions}
          onOpenTransaction={onOpenTransaction}
        />
      </ThemeProvider>
    );

    expect(screen.getAllByText('$1,250.50').length).toBeGreaterThan(0);
    expect(screen.getByText('+$3,000.00')).toBeOnTheScreen();
    expect(screen.getByText('\u2212$500.25')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-wallet-card-w-1'));
    expect(onOpenWallet).toHaveBeenCalledWith(wallets[0]);

    await fireEvent.press(screen.getByTestId('finance-tx-tx-1'));
    expect(onOpenTransaction).toHaveBeenCalledWith(recent[0]);

    await fireEvent.press(screen.getByTestId('finance-recent-all'));
    expect(onOpenAllTransactions).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('finance-overview-create'));
    expect(onCreateTransaction).toHaveBeenCalledTimes(1);
  });

  test('renders unreadable amount as em-dash with localized accessibility text', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceOverviewScreen
          status="ready"
          workspaceCurrency="USD"
          totalBalance="bad-value"
          wallets={wallets}
          monthLabel="December"
          recentTransactions={recent}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenWallet={jest.fn()}
          onOpenAllTransactions={jest.fn()}
          onOpenTransaction={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('—')).toBeOnTheScreen();
    expect(screen.getByLabelText('Unavailable amount')).toBeOnTheScreen();
  });

  test('keeps saved overview visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceOverviewScreen
          status="ready"
          offline
          workspaceCurrency="USD"
          totalBalance="1250.50"
          wallets={wallets}
          monthLabel="December"
          recentTransactions={recent}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenWallet={jest.fn()}
          onOpenAllTransactions={jest.fn()}
          onOpenTransaction={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Main Cash')).toBeOnTheScreen();
    expect(screen.getByText('Lunch')).toBeOnTheScreen();
  });
});
