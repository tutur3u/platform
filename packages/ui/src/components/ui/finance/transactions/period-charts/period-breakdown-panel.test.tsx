import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PeriodBreakdownPanel } from './period-breakdown-panel';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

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

type PanelProps = Partial<ComponentProps<typeof PeriodBreakdownPanel>>;

function panel(client: QueryClient, props: PanelProps) {
  return (
    <QueryClientProvider client={client}>
      <PeriodBreakdownPanel
        currency="USD"
        periodStart="2026-12-10"
        timezone="Asia/Ho_Chi_Minh"
        transactions={[]}
        viewMode="daily"
        workspaceId="ws-1"
        {...props}
      />
    </QueryClientProvider>
  );
}

function requestedStats(call = 0) {
  const url = new URL(
    String(mocks.fetch.mock.calls[call]?.[0]),
    'http://localhost'
  );
  expect(url.pathname).toBe('/api/workspaces/ws-1/transactions/stats');
  return url.searchParams;
}

describe('PeriodBreakdownPanel day statistics', () => {
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.fetch.mockReset();
    mocks.fetch.mockImplementation(async () =>
      Response.json({
        hasRedactedAmounts: false,
        netTotal: 60,
        totalExpense: -40,
        totalIncome: 100,
        totalTransactions: 2,
      })
    );
    vi.stubGlobal('fetch', mocks.fetch);
  });

  it('asks only for the wallet of the page, and again for another wallet', async () => {
    const { rerender } = render(panel(client, { walletId: 'wallet-1' }));

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    expect(requestedStats().get('walletId')).toBe('wallet-1');
    expect(requestedStats().get('start')).toBe('2026-12-09T17:00:00.000Z');
    expect(requestedStats().get('end')).toBe('2026-12-10T16:59:59.999Z');

    rerender(panel(client, { walletId: 'wallet-2' }));

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
    expect(requestedStats(1).get('walletId')).toBe('wallet-2');
  });

  it('counts the same rows as the filtered list', async () => {
    render(
      panel(client, {
        filters: {
          categoryIds: ['category-1', 'category-2'],
          end: '2026-12-31T16:59:59.999Z',
          q: 'rent',
          start: '2026-12-10T03:00:00.000Z',
          tagIds: ['tag-1'],
          transactionType: 'expense',
          userIds: ['user-1'],
          walletIds: ['wallet-1'],
        },
      })
    );

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    const query = requestedStats();
    expect(query.getAll('categoryIds')).toEqual(['category-1', 'category-2']);
    expect(query.getAll('tagIds')).toEqual(['tag-1']);
    expect(query.getAll('userIds')).toEqual(['user-1']);
    expect(query.getAll('walletIds')).toEqual(['wallet-1']);
    expect(query.get('q')).toBe('rent');
    expect(query.get('transactionType')).toBe('expense');
    // The filter starts within the day and ends after it.
    expect(query.get('start')).toBe('2026-12-10T03:00:00.000Z');
    expect(query.get('end')).toBe('2026-12-10T16:59:59.999Z');
  });
});
