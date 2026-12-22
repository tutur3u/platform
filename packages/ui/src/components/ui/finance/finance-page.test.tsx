import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { PermissionId } from '@tuturuuu/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FinancePage from './finance-page';
import { FinanceRouteProvider } from './finance-route-context';
import { FinanceReportTranslation } from './overview/report-translation';
import type { FinanceDashboardSearchParams } from './shared/metrics';

const mocks = vi.hoisted(() => ({
  metrics: vi.fn(),
  daily: vi.fn(),
  recent: vi.fn(),
  hidden: false,
  includeConfidential: true,
}));
vi.mock('@tuturuuu/internal-api/finance', () => ({
  getFinanceOverviewMetrics: mocks.metrics,
  listFinanceIncomeExpenseSummary: mocks.daily,
  listTransactions: mocks.recent,
}));
vi.mock('./shared/use-finance-confidential-visibility', () => ({
  FINANCE_HIDDEN_AMOUNT: '•••',
  useFinanceConfidentialVisibility: () => ({ isConfidential: mocks.hidden }),
  useFinanceIncludeConfidential: () => ({
    includeConfidential: mocks.includeConfidential,
  }),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('./overview/controls', () => ({ ReportControls: () => null }));
vi.mock('./budgets/budget-alerts', () => ({ BudgetAlerts: () => null }));
vi.mock('./overview/cash-flow', () => ({
  CashFlow: ({ hidden }: { hidden: boolean }) =>
    hidden ? 'masked-chart' : 'chart',
}));

describe('FinancePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date('2026-12-01T20:00:00Z'));
    mocks.hidden = false;
    mocks.includeConfidential = true;
    mocks.metrics.mockResolvedValue({
      invoiceCount: 7,
      inventoryPending: [],
      inventoryReconciliation: {
        grossSales: [],
        refunds: [],
        chargebackHolds: [],
        netSales: [],
      },
    });
    mocks.daily.mockResolvedValue({
      total_income: 0,
      total_expense: 0,
      net_total: 0,
      data: [{ period: '2026-12-01', total_income: 0, total_expense: 0 }],
    });
    mocks.recent.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function page(
    client: QueryClient,
    timezone: string,
    canViewInvoices: boolean,
    {
      extraPermissions = [],
      searchParams = {},
    }: {
      extraPermissions?: PermissionId[];
      searchParams?: FinanceDashboardSearchParams;
    } = {}
  ) {
    const permissions: PermissionId[] = [
      'view_finance_stats',
      'view_transactions',
      ...extraPermissions,
    ];
    return (
      <QueryClientProvider client={client}>
        <FinanceRouteProvider prefix="">
          <FinanceReportTranslation.Provider value={(key) => key}>
            <FinancePage
              wsId="demo"
              actorId="actor"
              currency="VND"
              timezone={timezone}
              canViewInvoices={canViewInvoices}
              permissions={{
                membershipType: 'MEMBER',
                wsId: 'demo',
                permissions,
                containsPermission: (name) => permissions.includes(name),
                withoutPermission: (name) => !permissions.includes(name),
              }}
              searchParams={searchParams}
            />
          </FinanceReportTranslation.Provider>
        </FinanceRouteProvider>
      </QueryClientProvider>
    );
  }

  it.each(['auto', 'Invalid/Zone'])(
    'uses UTC for %s and shows a separate recent empty state',
    async (zone) => {
      render(page(new QueryClient(), zone, false));
      expect(await screen.findByText('no-recent')).toBeInTheDocument();
      expect(mocks.metrics).toHaveBeenCalledWith(
        'demo',
        expect.objectContaining({
          startDate: '2026-12-01',
          endDate: '2026-12-01',
        })
      );
    }
  );

  it('isolates invoice access changes even if a cached count is nonzero', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 300000 } },
    });
    const { rerender } = render(page(client, 'UTC', true));
    expect(
      await screen.findByRole('link', { name: /invoices/ })
    ).toHaveAttribute('href', '/demo/invoices');
    rerender(page(client, 'UTC', false));
    expect(screen.queryByRole('link', { name: /invoices/ })).toBeNull();
    await waitFor(() => expect(mocks.metrics).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('no-recent')).toBeInTheDocument();
    expect(screen.queryByText('invoices')).toBeNull();
  });

  it('does not reveal a confidential description in the recent list', async () => {
    mocks.recent.mockResolvedValue([
      {
        id: 'row',
        amount: 5,
        description: 'Restricted text',
        is_description_confidential: true,
      },
    ]);
    render(page(new QueryClient(), 'UTC', false));
    expect(await screen.findByText('transaction')).toBeInTheDocument();
    expect(screen.queryByText('Restricted text')).toBeNull();
  });

  it.each([
    { setting: false, url: 'true' },
    { setting: true, url: 'false' },
  ])(
    'follows the include confidential setting ($setting) over a stale URL value ($url)',
    async ({ setting, url }) => {
      mocks.includeConfidential = setting;
      render(
        page(new QueryClient(), 'UTC', false, {
          extraPermissions: ['view_confidential_amount'],
          searchParams: { includeConfidential: url },
        })
      );
      expect(await screen.findByText('no-recent')).toBeInTheDocument();
      expect(mocks.metrics).toHaveBeenCalledTimes(1);
      expect(mocks.metrics).toHaveBeenCalledWith(
        'demo',
        expect.objectContaining({ includeConfidential: setting })
      );
    }
  );

  it('never requests confidential amounts without the permission', async () => {
    render(page(new QueryClient(), 'UTC', false));
    expect(await screen.findByText('no-recent')).toBeInTheDocument();
    expect(mocks.metrics).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ includeConfidential: false })
    );
  });

  it('masks a zero series without showing the empty state or loading recent rows', async () => {
    mocks.hidden = true;
    render(page(new QueryClient(), 'UTC', false));
    expect(await screen.findByText('masked-chart')).toBeInTheDocument();
    expect(screen.queryByText('empty')).toBeNull();
    expect(mocks.recent).not.toHaveBeenCalled();
  });
});
