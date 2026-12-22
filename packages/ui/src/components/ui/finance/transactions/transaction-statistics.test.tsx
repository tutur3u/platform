import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionStatistics } from './transaction-statistics';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const stats = {
  totalTransactions: 2,
  totalIncome: 100,
  totalExpense: -40,
  netTotal: 60,
  hasRedactedAmounts: false,
};

function renderTransactionStatistics() {
  return render(
    <TransactionStatistics currency="USD" stats={stats} transactions={[]} />
  );
}

describe('TransactionStatistics', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
  });

  it('masks transaction counts and totals when finance numbers are hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    renderTransactionStatistics();

    expect(screen.getAllByText('•••••').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText('2')).not.toBeInTheDocument();
    expect(screen.queryByText('$100')).not.toBeInTheDocument();
    expect(screen.queryByText('+$60')).not.toBeInTheDocument();
    const netCard = screen
      .getByText('workspace-finance-transactions.net-total')
      .closest('.rounded-xl');
    expect(netCard).toHaveClass('bg-muted/30');
    expect(netCard).not.toHaveClass('bg-dynamic-green/10');
  });

  it('shows transaction counts and totals when finance numbers are visible', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    renderTransactionStatistics();

    expect(screen.getByText('2')).toBeVisible();
    expect(screen.getByText('$100')).toBeVisible();
    expect(screen.getByText('$40')).toBeVisible();
    expect(screen.getByText('+$60')).toBeVisible();
  });

  it('shows totals in the currency they were added up in', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <TransactionStatistics
        currency="VND"
        stats={{ ...stats, currency: 'USD' }}
        transactions={[]}
      />
    );

    expect(screen.getByText('$100')).toBeVisible();
  });

  it('adds loaded rows in the currency the server converts them into', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <TransactionStatistics
        currency="VND"
        transactions={[
          {
            amount: 50_000,
            id: 'cash',
            report_amount: 2,
            report_currency: 'USD',
            wallet_currency: 'VND',
          },
        ]}
      />
    );

    expect(screen.getByText('≈ $2')).toBeVisible();
  });
});
