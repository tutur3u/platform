import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TransactionListScreen } from './TransactionListScreen';
import type {
  FinanceCategory,
  FinanceTransaction,
  FinanceWallet,
} from './types';

const wallets: FinanceWallet[] = [
  {
    id: 'w-1',
    name: 'Checking',
    type: 'STANDARD',
    currency: 'USD',
    balance: '900',
  },
];
const categories: FinanceCategory[] = [
  { id: 'c-1', name: 'Food', isExpense: true },
];
const txs: FinanceTransaction[] = [
  {
    id: 'tx-1',
    walletId: 'w-1',
    walletName: 'Checking',
    currency: 'USD',
    amount: '-12.50',
    kind: 'expense',
    categoryId: 'c-1',
    categoryName: 'Food',
    takenAtLabel: '12:00',
    dateGroupKey: '2026-12-25',
    dateGroupLabel: 'Dec 25, 2026',
    reportOptIn: true,
  },
];

describe('TransactionListScreen', () => {
  test('renders transactions, switches kind filter, selects wallet filter, and opens row', async () => {
    const onKindFilterChange = jest.fn();
    const onSelectWalletId = jest.fn();
    const onOpenTransaction = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TransactionListScreen
          status="ready"
          periodLabel="December 2026"
          transactions={txs}
          wallets={wallets}
          categories={categories}
          flowTotals={{ income: '100', expense: '12.50', currency: 'USD' }}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          kindFilter="all"
          onKindFilterChange={onKindFilterChange}
          selectedWalletId={null}
          onSelectWalletId={onSelectWalletId}
          selectedCategoryId={null}
          onSelectCategoryId={jest.fn()}
          onClearFilters={jest.fn()}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenTransaction={onOpenTransaction}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('+$100.00')).toBeOnTheScreen();
    expect(screen.getAllByText('\u2212$12.50').length).toBeGreaterThanOrEqual(
      2
    );
    await fireEvent.press(screen.getByTestId('finance-tx-tx-1'));
    expect(onOpenTransaction).toHaveBeenCalledWith(txs[0]);

    await fireEvent.press(screen.getByText('Income'));
    expect(onKindFilterChange).toHaveBeenCalledWith('income');

    await fireEvent.press(screen.getByTestId('tx-filter-wallet'));
    await fireEvent.press(screen.getByText('Checking'));
    expect(onSelectWalletId).toHaveBeenCalledWith('w-1');
  });

  test('keeps saved transactions visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <TransactionListScreen
          status="ready"
          offline
          periodLabel="December 2026"
          transactions={txs}
          wallets={wallets}
          categories={categories}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          kindFilter="all"
          onKindFilterChange={jest.fn()}
          selectedWalletId={null}
          onSelectWalletId={jest.fn()}
          selectedCategoryId={null}
          onSelectCategoryId={jest.fn()}
          onClearFilters={jest.fn()}
          showAmounts
          onToggleAmounts={jest.fn()}
          onOpenTransaction={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Food')).toBeOnTheScreen();
  });
});
