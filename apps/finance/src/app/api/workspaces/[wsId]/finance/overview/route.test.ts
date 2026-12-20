import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  invoices: vi.fn(),
  resolveFinanceRouteAuthContext: vi.fn(),
  serverError: vi.fn(),
}));

vi.mock('@/lib/invoice-route-access', () => ({
  readFinanceInvoicesEnabled: mocks.invoices,
}));
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: mocks.resolveFinanceRouteAuthContext,
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: {
    error: mocks.serverError,
  },
}));

describe('finance overview metrics route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.resolveFinanceRouteAuthContext.mockResolvedValue({ auth: 'context' });
  });

  it.each([
    ['view_transactions'],
    ['create_transactions', 'update_transactions'],
  ])(
    'checks report editor permissions before reading settings for a viewer missing %s',
    async (...missing: string[]) => {
      const from = vi.fn();
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'workspace',
          permissions: {
            withoutPermission: (permission: string) =>
              missing.includes(permission),
          },
          sbAdmin: { from },
          user: { id: 'user' },
        },
      });
      const { GET } = await import('./route.js');
      const response = await GET(
        new Request(
          'http://localhost/api/workspaces/workspace/finance/overview?reportSettings=true'
        ),
        { params: Promise.resolve({ wsId: 'workspace' }) }
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ available: false });
      expect(from).not.toHaveBeenCalled();
    }
  );
  it.each([
    [true, true, 7],
    [false, true, 0],
    [true, false, 0],
  ] as const)(
    'gates the private RPC invoice count (module %s, permission %s)',
    async (enabled, permitted, expected) => {
      mocks.invoices.mockResolvedValue(enabled);
      const rpc = vi.fn().mockResolvedValue({
        data: [
          {
            category_count: 4,
            invoice_count: 7,
            latest_transaction_at: '2026-05-24T00:00:00.000Z',
            net_total: 75,
            recent_expense_count: 1,
            recent_income_count: 2,
            recent_net_total: 55,
            recent_total_expense: 20,
            recent_total_income: 75,
            recent_transaction_count: 3,
            total_expense: 25,
            total_income: 100,
            transaction_count: 5,
            wallet_count: 2,
          },
        ],
        error: null,
      });
      const schema = vi.fn(() => ({ rpc }));

      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'ws-1',
          permissions: {
            withoutPermission: vi.fn(
              (permission: string) =>
                permission !== 'view_finance_stats' &&
                !(permitted && permission === 'view_invoices')
            ),
          },
          sbAdmin: { schema },
          user: { id: 'user-1' },
        },
      });

      const { GET } = await import('./route.js');
      const response = await GET(
        new Request(
          'http://localhost/api/workspaces/ws-1/finance/overview?view=month&startDate=2026-05-01&endDate=2026-05-31&includeConfidential=false'
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      if (permitted)
        expect(mocks.invoices).toHaveBeenCalledWith({ schema }, 'ws-1');
      else expect(mocks.invoices).not.toHaveBeenCalled();
      expect(schema).toHaveBeenCalledWith('private');
      expect(rpc).toHaveBeenCalledWith('get_finance_overview_metrics', {
        _actor_id: 'user-1',
        _end_date: '2026-05-31',
        _start_date: '2026-05-01',
        _view: 'month',
        _ws_id: 'ws-1',
        include_confidential: false,
      });
      await expect(response.json()).resolves.toEqual({
        categoryCount: 4,
        invoiceCount: expected,
        inventoryPending: [],
        inventoryReconciliation: {
          chargebackHolds: [],
          chargebackReleases: [],
          grossSales: [],
          netSales: [],
          pending: [],
          providers: [],
          refunds: [],
        },
        latestTransactionAt: '2026-05-24T00:00:00.000Z',
        netTotal: 75,
        recentExpenseCount: 1,
        recentIncomeCount: 2,
        recentNetTotal: 55,
        recentTotalExpense: 20,
        recentTotalIncome: 75,
        recentTransactionCount: 3,
        totalExpense: 25,
        totalIncome: 100,
        transactionCount: 5,
        walletCount: 2,
      });
    }
  );

  it('rejects users without finance statistics access before calling the RPC', async () => {
    const schema = vi.fn();

    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: {
          withoutPermission: vi.fn(
            (permission: string) => permission === 'view_finance_stats'
          ),
        },
        sbAdmin: { schema },
        user: { id: 'user-1' },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request('http://localhost/api/workspaces/ws-1/finance/overview'),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(403);
    expect(schema).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      message: 'Insufficient permissions',
    });
  });

  it('rejects oversized daily ranges before resolving finance auth context', async () => {
    const { GET } = await import('./route.js');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/finance/overview?view=date&startDate=2000-01-01&endDate=2026-06-01'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(400);
    expect(mocks.resolveFinanceRouteAuthContext).not.toHaveBeenCalled();
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      message: 'Date range cannot exceed 366 days',
    });
  });
});
