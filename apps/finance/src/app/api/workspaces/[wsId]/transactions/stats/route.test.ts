import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  privateRpc: vi.fn(),
  rpc: vi.fn(),
  withoutPermission: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: async () => ({ type: 'session' }),
}));

const WALLET_ID = '11111111-1111-4111-8111-111111111111';

async function getStats(query = '') {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/workspaces/ws-1/transactions/stats${query}`
    ),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
}

describe('transaction stats route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.withoutPermission.mockReturnValue(false);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: { withoutPermission: mocks.withoutPermission },
        sbAdmin: { schema: () => ({ rpc: mocks.privateRpc }) },
        supabase: { rpc: mocks.rpc },
        user: { id: 'user-1' },
      },
    });
    mocks.rpc.mockResolvedValue({
      data: [
        {
          has_redacted_amounts: false,
          net_total: '-2',
          total_expense: '-2',
          total_income: '0',
          total_transactions: 1,
        },
      ],
      error: null,
    });
    mocks.privateRpc.mockResolvedValue({ data: 'USD', error: null });
  });

  it('names the currency of the totals', async () => {
    const response = await getStats(`?walletId=${WALLET_ID}`);

    await expect(response.json()).resolves.toEqual({
      currency: 'USD',
      hasRedactedAmounts: false,
      netTotal: -2,
      totalExpense: -2,
      totalIncome: 0,
      totalTransactions: 1,
    });
    expect(mocks.privateRpc).toHaveBeenCalledWith('finance_report_currency', {
      _wallet_ids: [WALLET_ID],
      _ws_id: 'ws-1',
    });
  });

  it('returns the totals before the database can name their currency', async () => {
    mocks.privateRpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202' },
    });

    const response = await getStats();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ totalExpense: -2 });
    expect(body).not.toHaveProperty('currency');
  });

  it('reads nothing for a member who cannot view transactions', async () => {
    mocks.withoutPermission.mockReturnValue(true);

    const response = await getStats();

    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });
});
