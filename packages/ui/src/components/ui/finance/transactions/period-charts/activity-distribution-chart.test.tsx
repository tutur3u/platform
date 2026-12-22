import { render } from '@testing-library/react';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ActivityDistributionChart } from './activity-distribution-chart';

const mocks = vi.hoisted(() => ({ data: vi.fn() }));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('next-themes', () => ({ useTheme: () => ({}) }));
vi.mock('../../../chart', () => ({
  ChartContainer: ({ children }: { children: ReactNode }) => children,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));
vi.mock('recharts', () => ({
  Bar: () => null,
  BarChart: ({ data }: { data: unknown }) => {
    mocks.data(data);
    return null;
  },
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  XAxis: () => null,
  YAxis: () => null,
}));

const row = (values: Partial<Transaction>) =>
  ({
    taken_at: '2026-12-01T05:00:00Z',
    wallet_currency: 'USD',
    ...values,
  }) as Transaction;

describe('ActivityDistributionChart', () => {
  it('adds amounts in one currency and leaves transfers out', () => {
    render(
      <ActivityDistributionChart
        currency="USD"
        periodStart="2026-01-01"
        transactions={[
          row({ amount: 10 }),
          row({ amount: -4 }),
          row({
            amount: -50_000,
            report_amount: -2,
            report_currency: 'USD',
            wallet_currency: 'VND',
          }),
          // No rate is known, so it cannot be added.
          row({ amount: -100, wallet_currency: 'EUR' }),
          row({
            amount: -500,
            transfer: {
              linked_transaction_id: 'other',
            } as Transaction['transfer'],
          }),
        ]}
        viewMode="yearly"
      />
    );

    const buckets = mocks.data.mock.lastCall?.[0] as {
      expense: number;
      income: number;
    }[];
    expect(buckets[11]).toMatchObject({ expense: 6, income: 10 });
  });
});
