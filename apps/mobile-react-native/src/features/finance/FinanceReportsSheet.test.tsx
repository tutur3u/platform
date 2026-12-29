import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type {
  ExchangeRate,
  FinanceTransaction,
} from '../../logic/finance/types';
import { ThemeProvider } from '../../ui';
import { FinanceReportPeriodBars } from './FinanceReportCharts';
import { FinanceReportsSheet } from './FinanceReportsSheet';
import type { FinanceReportWallet } from './reportTypes';

const wallets: FinanceReportWallet[] = [
  { id: 'w-usd', name: 'USD Wallet', currency: 'USD', reportOptIn: true },
  { id: 'w-vnd', name: 'VND Wallet', currency: 'VND', reportOptIn: true },
];

const sampleTransactions: FinanceTransaction[] = [
  {
    id: 'tx-1',
    amount: '100.00',
    reportAmount: null,
    reportCurrency: null,
    description: 'Salary',
    categoryId: 'cat-salary',
    walletId: 'w-usd',
    takenAt: '2026-11-10T10:00:00.000Z',
    createdAt: '2026-11-10T10:00:00.000Z',
    categoryName: 'Salary',
    categoryIcon: null,
    categoryColor: null,
    walletName: 'USD Wallet',
    walletCurrency: 'USD',
    walletIcon: null,
    walletImageSrc: null,
    reportOptIn: true,
    isAmountConfidential: false,
    isDescriptionConfidential: false,
    isCategoryConfidential: false,
    tags: [],
    creatorFullName: null,
    creatorId: null,
    platformCreatorId: null,
    transfer: null,
  },
  {
    id: 'tx-2',
    amount: '-25.50',
    reportAmount: null,
    reportCurrency: null,
    description: 'Lunch',
    categoryId: 'cat-food',
    walletId: 'w-usd',
    takenAt: '2026-11-10T12:00:00.000Z',
    createdAt: '2026-11-10T12:00:00.000Z',
    categoryName: 'Food',
    categoryIcon: null,
    categoryColor: null,
    walletName: 'USD Wallet',
    walletCurrency: 'USD',
    walletIcon: null,
    walletImageSrc: null,
    reportOptIn: true,
    isAmountConfidential: false,
    isDescriptionConfidential: false,
    isCategoryConfidential: false,
    tags: [],
    creatorFullName: null,
    creatorId: null,
    platformCreatorId: null,
    transfer: null,
  },
];

const fixedNow = new Date('2026-11-20T12:00:00.000Z');

describe('FinanceReportsSheet', () => {
  test('hides amounts, charts, and accessibility labels when showAmounts is false', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          showAmounts={false}
          now={fixedNow}
          timeZone="UTC"
          transactions={sampleTransactions}
        />
      </ThemeProvider>
    );

    const income = screen.getByTestId('finance-report-income');
    expect(income.props.children).toBe('••••••');
    expect(income.props.accessibilityLabel).toBe('Hidden amount');
    expect(screen.queryByTestId('finance-report-period-bars')).toBeNull();
    expect(screen.queryByTestId('finance-report-movement-card')).toBeNull();
    expect(screen.getByText('Food')).toBeOnTheScreen();
    expect(screen.queryByText('$25.50')).toBeNull();
  });

  test('FinanceReportPeriodBars masks stubs and accessibility label if rendered directly while hidden', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceReportPeriodBars
          showAmounts={false}
          locale="en"
          buckets={[
            {
              index: 0,
              label: '1',
              income: '100.00',
              expense: '50.00',
              incomeMinor: 10000n,
              expenseMinor: 5000n,
              incomePercent: 100,
              expensePercent: 50,
            },
          ]}
        />
      </ThemeProvider>
    );

    const chart = screen.getByTestId('finance-report-period-bars');
    expect(chart.props.accessibilityLabel).toBe('Hidden amount');
    expect(screen.queryByTestId('finance-report-bar-in-0')).toBeNull();
    expect(screen.queryByTestId('finance-report-bar-out-0')).toBeNull();
  });

  test('shows exact report totals, charts, and converted/excluded currency notices when visible', async () => {
    const rates: ExchangeRate[] = [
      {
        baseCurrency: 'USD',
        targetCurrency: 'VND',
        rate: '25000',
        date: '2026-11-20',
      },
    ];
    await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={[wallets[0]!]}
          workspaceCurrency="USD"
          exchangeRates={rates}
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          transactions={[
            ...sampleTransactions,
            {
              ...sampleTransactions[0]!,
              id: 'tx-eur',
              amount: '50.00',
              walletCurrency: 'EUR',
            },
          ]}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('finance-report-income').props.children).toBe(
      '+$100.00'
    );
    expect(screen.getByTestId('finance-report-expense').props.children).toBe(
      '−$25.50'
    );
    expect(screen.getByTestId('finance-report-net').props.children).toBe(
      '+$74.50'
    );
    expect(screen.getByTestId('finance-report-period-bars')).toBeOnTheScreen();
    expect(
      screen.getByTestId('finance-report-movement-card')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('finance-reports-excluded-currency-banner')
    ).toBeOnTheScreen();
  });

  test('renders no-permission with only general area title and no selectors or cached data', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats={false}
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          transactions={sampleTransactions}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Reports')).toBeOnTheScreen();
    expect(
      screen.getByTestId('finance-reports-no-permission')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-reports-wallet-select')).toBeNull();
    expect(screen.queryByTestId('finance-report-flow-card')).toBeNull();
  });

  test('covers loading, empty, error with retry, and offline states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          status="loading"
          now={fixedNow}
          timeZone="UTC"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          status="empty"
          now={fixedNow}
          timeZone="UTC"
          transactions={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('finance-reports-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          status="error"
          now={fixedNow}
          timeZone="UTC"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          offline
          now={fixedNow}
          timeZone="UTC"
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('finance-reports-offline')).toBeOnTheScreen();
  });

  test('resets state, closes sheet, and ignores late async responses when scopeKey changes', async () => {
    let resolveLoad!: (rows: readonly FinanceTransaction[]) => void;
    const onLoadTransactions = jest.fn(
      () =>
        new Promise<readonly FinanceTransaction[]>((resolve) => {
          resolveLoad = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={onClose}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          onLoadTransactions={onLoadTransactions}
        />
      </ThemeProvider>
    );

    expect(onLoadTransactions).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-2:ws-2"
          visible
          onClose={onClose}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          onLoadTransactions={onLoadTransactions}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);

    // Resolving the stale load from acc-1:ws-1 must not populate acc-2:ws-2.
    resolveLoad(sampleTransactions);
    await waitFor(() => {
      expect(screen.queryByText('+$100.00')).toBeNull();
    });
    // Transitioning scopeKey must not fire a stray load with the old workspace's wallet.
    expect(onLoadTransactions).toHaveBeenCalledTimes(1);
  });

  test('shows offline state instead of stale wallet or period rows when navigating while offline', async () => {
    const onLoadTransactions = jest.fn().mockResolvedValue(sampleTransactions);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          onLoadTransactions={onLoadTransactions}
        />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('finance-report-income').props.children).toBe(
        '+$100.00'
      );
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={wallets}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          offline
          now={fixedNow}
          timeZone="UTC"
          onLoadTransactions={onLoadTransactions}
        />
      </ThemeProvider>
    );

    // Stepping to previous period while offline shows offline state, not empty.
    await fireEvent.press(screen.getByTestId('finance-reports-prev'));
    expect(screen.getByTestId('finance-reports-offline')).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-reports-empty')).toBeNull();
    expect(screen.queryByTestId('finance-report-income')).toBeNull();
  });

  test('recomputes period boundaries when timeZone changes', async () => {
    // 2026-10-31T20:00:00Z is Oct 31 in UTC, but Nov 1 03:00 in Asia/Ho_Chi_Minh (+07:00).
    const boundaryTx: FinanceTransaction = {
      ...sampleTransactions[0]!,
      id: 'tx-boundary',
      amount: '50.00',
      takenAt: '2026-10-31T20:00:00.000Z',
      createdAt: '2026-10-31T20:00:00.000Z',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={[wallets[0]!]}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="UTC"
          transactions={[boundaryTx]}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('finance-reports-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceReportsSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          wallets={[wallets[0]!]}
          workspaceCurrency="USD"
          canViewStats
          showAmounts
          now={fixedNow}
          timeZone="Asia/Ho_Chi_Minh"
          transactions={[boundaryTx]}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('finance-report-income').props.children).toBe(
      '+$50.00'
    );
  });
});
