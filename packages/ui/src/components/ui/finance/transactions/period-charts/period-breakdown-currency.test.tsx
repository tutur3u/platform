import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PeriodBreakdownPanel } from './period-breakdown-panel';

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('../../../../../hooks/use-exchange-rates', () => ({
  useExchangeRates: () => ({ data: { data: [] } }),
}));
vi.mock('./category-donut-chart', () => ({ CategoryDonutChart: () => null }));
vi.mock('./activity-distribution-chart', () => ({
  ActivityDistributionChart: () => null,
}));

const rows = [
  { amount: 3, id: '1', wallet_currency: 'USD' },
  { amount: -1, id: '2', wallet_currency: 'VND' },
] as Transaction[];

describe('PeriodBreakdownPanel currency', () => {
  beforeEach(() => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';
  });

  it('shows the server totals in the currency they were added up in', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PeriodBreakdownPanel
          currency="USD"
          periodStart="2026-12-01"
          periodStats={{
            currency: 'USD',
            netTotal: 2,
            totalExpense: -1.5,
            totalIncome: 3.5,
            transactionCount: 2,
          }}
          transactions={rows}
          viewMode="monthly"
        />
      </QueryClientProvider>
    );

    expect(screen.getByText('$3.5')).toBeVisible();
    expect(screen.getByText('$1.5')).toBeVisible();
    expect(screen.getByText('$2')).toBeVisible();
  });
});
