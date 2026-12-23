import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const getFinanceRouteContext = vi.fn();
  const resolveFinanceRouteAuthContext = vi.fn();
  const privateRpc = vi.fn();
  const rpc = vi.fn();
  const serverLoggerError = vi.fn();
  const serverLoggerWarn = vi.fn();
  const withoutPermission = vi.fn();

  return {
    getFinanceRouteContext,
    privateRpc,
    resolveFinanceRouteAuthContext,
    rpc,
    serverLoggerError,
    serverLoggerWarn,
    withoutPermission,
  };
});

const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: (
    ...args: Parameters<typeof mocks.resolveFinanceRouteAuthContext>
  ) => mocks.resolveFinanceRouteAuthContext(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: {
    error: (...args: Parameters<typeof mocks.serverLoggerError>) =>
      mocks.serverLoggerError(...args),
    warn: (...args: Parameters<typeof mocks.serverLoggerWarn>) =>
      mocks.serverLoggerWarn(...args),
  },
}));

vi.mock('../inventory-source-enrichment', () => ({
  loadInventoryTransactionSources: async () => new Map(),
}));

const periodTransaction = {
  amount: 125000,
  category: 'Income',
  category_color: '#22c55e',
  category_icon: 'wallet',
  category_id: 'category-1',
  created_at: '2026-06-11T00:00:00.000Z',
  creator_id: null,
  description: 'Income transaction',
  id: 'tx-1',
  is_amount_confidential: false,
  is_category_confidential: false,
  is_description_confidential: false,
  platform_creator_id: null,
  report_opt_in: true,
  taken_at: '2026-06-11T00:00:00.000Z',
  wallet: 'Main Wallet',
  wallet_id: 'wallet-1',
  ws_id: 'ws-1',
};

describe('workspace transaction periods route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mocks.withoutPermission.mockReturnValue(false);
    mocks.resolveFinanceRouteAuthContext.mockResolvedValue({
      type: 'session',
    });
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: {
          withoutPermission: mocks.withoutPermission,
        },
        sbAdmin: { schema: () => ({ rpc: mocks.privateRpc }) },
        supabase: {
          rpc: mocks.rpc,
        },
        user: {
          id: 'user-1',
        },
      },
    });
    mocks.privateRpc.mockImplementation(async (functionName: string) => ({
      data: functionName === 'finance_report_currency' ? 'USD' : [],
      error: null,
    }));
  });

  const twoDollars = () =>
    mocks.rpc.mockImplementation(async (functionName: string) => ({
      data:
        functionName === 'get_transactions_by_period'
          ? [
              {
                has_more: false,
                has_redacted_amounts: false,
                net_total: 2,
                period_end: '2026-06-30T23:59:59.999Z',
                period_start: '2026-06-01T00:00:00.000Z',
                total_expense: 0,
                total_income: 2,
                transaction_count: 1,
                transactions: [{ ...periodTransaction, amount: 2 }],
              },
            ]
          : [
              {
                tags: [],
                transaction_id: 'tx-1',
                transfer: null,
                wallet_currency: 'USD',
              },
            ],
      error: null,
    }));
  const getMonths = async (query = '') => {
    const { GET } = await import('./route');
    return GET(
      new Request(
        `http://localhost/api/workspaces/ws-1/transactions/periods?viewMode=monthly${query}`
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );
  };

  it('names the currency of the totals and of every row', async () => {
    twoDollars();

    const response = await getMonths('&walletIds=wallet-1');

    await expect(response.json()).resolves.toMatchObject({
      data: [
        {
          currency: 'USD',
          netTotal: 2,
          transactions: [{ amount: 2, wallet_currency: 'USD' }],
        },
      ],
    });
    expect(mocks.privateRpc).toHaveBeenCalledWith('finance_report_currency', {
      _wallet_ids: ['wallet-1'],
      _ws_id: 'ws-1',
    });
  });

  it('converts every row of a list above the row limit of the database', async () => {
    const ids = Array.from({ length: 2300 }, (_, index) => `tx-${index}`);
    const answer = (rows: unknown[]) => ({
      data: rows.slice(0, 1000),
      error: null,
    });
    mocks.rpc.mockImplementation(
      async (name: string, args: { p_transaction_ids: string[] }) =>
        name === 'get_transactions_by_period'
          ? answer([
              {
                transactions: ids.map((id) => ({
                  ...periodTransaction,
                  amount: 20,
                  id,
                })),
              },
            ])
          : answer(
              args.p_transaction_ids.map((id) => ({
                tags: [],
                transaction_id: id,
                transfer: null,
                wallet_currency: 'USD',
              }))
            )
    );
    mocks.privateRpc.mockImplementation(
      async (name: string, args: { _transaction_ids: string[] }) =>
        name === 'finance_report_currency'
          ? { data: 'VND', error: null }
          : answer(
              args._transaction_ids.map((id) => ({
                rate: 25_000,
                transaction_id: id,
              }))
            )
    );

    const { data } = await (await getMonths()).json();
    const rows: { report_amount: number; wallet_currency: string }[] =
      data[0].transactions;

    expect(rows).toHaveLength(ids.length);
    expect(new Set(rows.map((row) => row.report_amount))).toEqual(
      new Set([500_000])
    );
    expect(new Set(rows.map((row) => row.wallet_currency))).toEqual(
      new Set(['USD'])
    );
  });

  it('returns the periods before the database can name their currency', async () => {
    twoDollars();
    mocks.privateRpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202' },
    });

    const response = await getMonths();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data[0]).toMatchObject({ netTotal: 2 });
    expect(body.data[0]).not.toHaveProperty('currency');
  });

  it('falls back to period transactions without tags when enrichment is unavailable', async () => {
    mocks.rpc.mockImplementation(async (functionName: string) => {
      if (functionName === 'get_transactions_by_period') {
        return {
          data: [
            {
              has_more: false,
              has_redacted_amounts: false,
              net_total: 125000,
              period_end: '2026-06-30T23:59:59.999Z',
              period_start: '2026-06-01T00:00:00.000Z',
              total_expense: 0,
              total_income: 125000,
              transaction_count: 1,
              transactions: [periodTransaction],
            },
          ],
          error: null,
        };
      }

      if (functionName === 'get_transaction_list_enrichment') {
        return {
          data: null,
          error: {
            code: 'PGRST202',
            message:
              'Could not find the function public.get_transaction_list_enrichment in the schema cache',
          },
        };
      }

      return { data: null, error: new Error(`Unexpected RPC ${functionName}`) };
    });

    const { GET } = await import('./route');

    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/periods?viewMode=monthly'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    await expect(response.json()).resolves.toMatchObject({
      data: [
        {
          hasRedactedAmounts: false,
          netTotal: 125000,
          transactions: [
            {
              id: 'tx-1',
              tags: [],
              wallet: 'Main Wallet',
            },
          ],
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    expect(response.status).toBe(200);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'Transaction list enrichment unavailable; continuing without enrichment',
      expect.objectContaining({
        normalizedWsId: 'ws-1',
        route: 'transactions/periods',
        transactionCount: 1,
      })
    );
  });

  it.each([
    ['without', false],
    ['with', true],
  ])(
    'reads creator contacts of this workspace only, %s email by permission',
    async (_case, showsEmail) => {
      const contactFilters: [string, ...unknown[]][] = [];
      const table = (rows: unknown[], log?: typeof contactFilters) => {
        const query = {
          select: () => query,
          eq: (...args: unknown[]) => {
            log?.push(['eq', ...args]);
            return query;
          },
          in: (...args: unknown[]) => {
            log?.push(['in', ...args]);
            return Promise.resolve({ data: rows, error: null });
          },
        };
        return query;
      };
      const sessionTables: string[] = [];
      mocks.withoutPermission.mockImplementation(
        (permission: string) =>
          permission === 'view_users_private_info' && !showsEmail
      );
      mocks.rpc.mockImplementation(async (functionName: string) =>
        functionName === 'get_transactions_by_period'
          ? {
              data: [
                {
                  period_start: '2026-06-01T00:00:00.000Z',
                  period_end: '2026-06-30T23:59:59.999Z',
                  transactions: [
                    { ...periodTransaction, creator_id: 'contact-1' },
                  ],
                },
              ],
              error: null,
            }
          : { data: [], error: null }
      );
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'ws-1',
          permissions: { withoutPermission: mocks.withoutPermission },
          sbAdmin: {
            schema: () => ({
              from: () => table([]),
              rpc: mocks.privateRpc,
            }),
            from: (name: string) => {
              expect(name).toBe('workspace_users');
              return table(
                [
                  {
                    id: 'contact-1',
                    full_name: 'Synthetic Person',
                    email: 'person@example.invalid',
                    avatar_url: null,
                  },
                ],
                contactFilters
              );
            },
          },
          supabase: {
            from: (name: string) => {
              sessionTables.push(name);
              return table([]);
            },
            rpc: mocks.rpc,
          },
          user: { id: 'user-1' },
        },
      });

      const { GET } = await import('./route');
      const response = await GET(
        new Request(
          'http://localhost/api/workspaces/ws-1/transactions/periods'
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
      expect(response.status).toBe(200);
      const { user } = (await response.json()).data[0].transactions[0];
      expect(user.full_name).toBe('Synthetic Person');
      expect(user.email).toBe(
        showsEmail ? 'person@example.invalid' : undefined
      );
      expect(contactFilters).toEqual([
        ['eq', 'ws_id', 'ws-1'],
        ['in', 'id', ['contact-1']],
      ]);
      expect(sessionTables).not.toContain('workspace_users');
    }
  );
});
