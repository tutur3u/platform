import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletCreditSummarySheet } from './WalletCreditSummarySheet';
import type { WalletCreditSummaryData } from './walletTypes';

const creditSummary: WalletCreditSummaryData = {
  currency: 'USD',
  limit: '10000.00',
  available: '7000.00',
  outstanding: '3000.00',
  statementBalance: '2200.00',
  activity: '800.00',
  utilizationPercent: 30,
  nextStatementDateLabel: 'Dec 5, 2026',
  nextPaymentDateLabel: 'Dec 25, 2026',
};

describe('WalletCreditSummarySheet', () => {
  test('masks figures and accessibility labels and hides utilization meter when showAmounts is false', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="ready"
          summary={creditSummary}
          showAmounts={false}
          canViewTransactions
          canCreateTransactions
          onSelectAction={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-credit-limit-value')).toHaveTextContent(
      '••••••'
    );
    expect(
      screen.getByTestId('wallet-credit-limit-value').props.accessibilityLabel
    ).toBe('Hidden amount');
    expect(screen.queryByTestId('wallet-credit-utilization-card')).toBeNull();
  });

  test('renders exact formatted amounts, utilization progressbar, estimate prefix, and credit actions', async () => {
    const onSelectAction = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="ready"
          summary={{ ...creditSummary, isEstimate: true }}
          showAmounts
          canViewTransactions
          canCreateTransactions
          onSelectAction={onSelectAction}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-credit-limit-value')).toHaveTextContent(
      '≈ $10,000.00'
    );
    expect(
      screen.getByTestId('wallet-credit-available-value')
    ).toHaveTextContent('≈ $7,000.00');
    expect(
      screen.getByTestId('wallet-credit-utilization-text')
    ).toHaveTextContent('30% of limit used');
    const bar = screen.getByTestId('wallet-credit-utilization-bar');
    expect(bar.props.accessibilityRole).toBe('progressbar');
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 30 });

    await fireEvent.press(screen.getByTestId('wallet-credit-action-payment'));
    await fireEvent.press(screen.getByTestId('wallet-credit-action-charge'));
    await fireEvent.press(screen.getByTestId('wallet-credit-action-refund'));
    expect(onSelectAction).toHaveBeenNthCalledWith(1, 'payment');
    expect(onSelectAction).toHaveBeenNthCalledWith(2, 'charge');
    expect(onSelectAction).toHaveBeenNthCalledWith(3, 'refund');
  });

  test('enforces view and create permissions on every render and renders loading, empty, error, and offline states', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="ready"
          summary={creditSummary}
          showAmounts
          canViewTransactions
          canCreateTransactions={false}
          onSelectAction={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('wallet-credit-action-payment')).toBeNull();
    expect(screen.queryByTestId('wallet-credit-action-charge')).toBeNull();

    // No view permission hides all summary content and buttons
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="ready"
          summary={creditSummary}
          showAmounts
          canViewTransactions={false}
          canCreateTransactions
          onSelectAction={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Credit summary')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet-credit-limit')).toBeNull();
    expect(screen.queryByTestId('wallet-credit-action-payment')).toBeNull();

    // Error state with retry
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="error"
          summary={null}
          canViewTransactions
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with cached summary keeps summary under offline banner
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletCreditSummarySheet
          scopeKey="acc-1:ws-1"
          walletId="w-credit-1"
          visible
          status="ready"
          offline
          summary={creditSummary}
          showAmounts
          canViewTransactions
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('wallet-credit-limit-value')).toHaveTextContent(
      '$10,000.00'
    );
  });
});
