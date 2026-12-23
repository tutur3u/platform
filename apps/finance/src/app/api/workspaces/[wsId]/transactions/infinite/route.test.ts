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

const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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

const transaction = {
  amount: 125000,
  category_color: '#22c55e',
  category_icon: 'wallet',
  category_id: 'category-1',
  category_name: 'Income',
  created_at: '2026-06-11T00:00:00.000Z',
  creator_avatar_url: null,
  creator_email: 'creator@example.com',
  creator_full_name: 'Creator',
  creator_id: 'creator-1',
  description: 'Income transaction',
  id: 'tx-1',
  invoice_id: null,
  is_amount_confidential: false,
  is_category_confidential: false,
  is_description_confidential: false,
  platform_creator_id: null,
  report_opt_in: true,
  taken_at: '2026-06-11T00:00:00.000Z',
  total_count: null,
  wallet_id: 'wallet-1',
  wallet_name: 'Main Wallet',
};

describe('workspace transactions infinite route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mocks.withoutPermission.mockReturnValue(false);
    mocks.privateRpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202' },
    });
    mocks.resolveFinanceRouteAuthContext.mockResolvedValue({
      type: 'session',
    });
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: {
          withoutPermission: mocks.withoutPermission,
        },
        sbAdmin: {
          schema: () => ({ rpc: mocks.privateRpc }),
        },
        supabase: {
          rpc: mocks.rpc,
        },
        user: {
          id: 'user-1',
        },
      },
    });
  });

  it('returns enriched transactions from the enrichment RPC', async () => {
    mocks.rpc.mockImplementation(async (functionName: string) => {
      if (functionName === 'get_wallet_transactions_with_permissions') {
        return { data: [transaction], error: null };
      }

      if (functionName === 'get_transaction_list_enrichment') {
        return {
          data: [
            {
              tags: [
                {
                  color: '#22c55e',
                  id: 'tag-1',
                  name: 'Salary',
                },
              ],
              transaction_id: 'tx-1',
              transfer: {
                is_origin: true,
                linked_amount: -125000,
                linked_amount_redacted: false,
                linked_is_amount_confidential: false,
                linked_transaction_id: 'tx-2',
                linked_wallet_currency: 'VND',
                linked_wallet_id: 'wallet-2',
                linked_wallet_name: 'Savings',
              },
              wallet_currency: 'VND',
              wallet_icon: 'wallet',
              wallet_image_src: null,
            },
          ],
          error: null,
        };
      }

      return { data: null, error: new Error(`Unexpected RPC ${functionName}`) };
    });

    const { GET } = await import('./route');

    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/infinite?limit=20'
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
          id: 'tx-1',
          tags: [
            {
              color: '#22c55e',
              id: 'tag-1',
              name: 'Salary',
            },
          ],
          transfer: {
            is_origin: true,
            linked_amount: -125000,
            linked_amount_redacted: false,
            linked_is_amount_confidential: false,
            linked_transaction_id: 'tx-2',
            linked_wallet_id: 'wallet-2',
            linked_wallet_name: 'Savings',
          },
          wallet: 'Main Wallet',
          wallet_currency: 'VND',
          wallet_icon: 'wallet',
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    expect(response.status).toBe(200);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });

  it('converts amounts at the rate the database gives for their day', async () => {
    const listed = [
      { ...transaction, amount: 50_000, id: 'same-currency' },
      { ...transaction, amount: -2, id: 'foreign' },
      { ...transaction, amount: null, id: 'hidden' },
      { ...transaction, amount: 9, id: 'without-rate' },
      { ...transaction, amount: 9, id: 'without-row' },
    ];
    mocks.rpc.mockImplementation(async (functionName: string) => ({
      data:
        functionName === 'get_wallet_transactions_with_permissions'
          ? listed
          : [],
      error: null,
    }));
    mocks.privateRpc.mockImplementation(async (functionName: string) => ({
      data:
        functionName === 'finance_report_currency'
          ? 'VND'
          : [
              { rate: 1, transaction_id: 'same-currency' },
              { rate: 25_000, transaction_id: 'foreign' },
              { rate: 25_000, transaction_id: 'hidden' },
              { rate: null, transaction_id: 'without-rate' },
            ],
      error: null,
    }));

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/infinite?walletId=wallet-1'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );
    const { data } = await response.json();

    expect(
      data.map((row: { report_amount: number; report_currency: string }) => [
        row.report_amount,
        row.report_currency,
      ])
    ).toEqual([
      [50_000, 'VND'],
      [-50_000, 'VND'],
      [null, 'VND'],
      [null, 'VND'],
      [null, 'VND'],
    ]);
    expect(mocks.privateRpc).toHaveBeenCalledWith('finance_transaction_rates', {
      _transaction_ids: listed.map(({ id }) => id),
      _wallet_ids: ['wallet-1'],
      _ws_id: 'ws-1',
    });
  });

  it('falls back to base transactions when enrichment is permission-denied during rollout', async () => {
    mocks.rpc.mockImplementation(async (functionName: string) => {
      if (functionName === 'get_wallet_transactions_with_permissions') {
        return { data: [transaction], error: null };
      }

      if (functionName === 'get_transaction_list_enrichment') {
        return {
          data: null,
          error: {
            code: 'P0001',
            message: 'Permission denied',
          },
        };
      }

      return { data: null, error: new Error(`Unexpected RPC ${functionName}`) };
    });

    const { GET } = await import('./route');

    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/infinite?limit=20'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data[0]).toMatchObject({
      id: 'tx-1',
      tags: [],
      wallet: 'Main Wallet',
    });
    expect(body.data[0]).not.toHaveProperty('wallet_currency');
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'Transaction list enrichment unavailable; continuing without enrichment',
      expect.objectContaining({
        normalizedWsId: 'ws-1',
        route: 'transactions/infinite',
        transactionCount: 1,
      })
    );
  });

  it('keeps main transaction RPC failures fatal', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: new Error('main transaction list failed'),
    });

    const { GET } = await import('./route');

    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/infinite?limit=20'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    await expect(response.json()).resolves.toEqual({
      message: 'main transaction list failed',
    });
    expect(response.status).toBe(500);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error fetching transactions',
      {
        error: expect.any(Error),
      }
    );
  });

  describe('pages of an import that shares both times', () => {
    const time = '2026-06-11T00:00:00.123456+00:00';
    const id = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const rows = [3, 2, 1].map((n) => ({
      ...transaction,
      created_at: time,
      id: id(n),
      taken_at: time,
    }));
    const getPage = async (query: string) => {
      const { GET } = await import('./route');
      return GET(
        new Request(
          `http://localhost/api/workspaces/ws-1/transactions/infinite?limit=2${query}`
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
    };
    const mockList = (data: unknown[]) =>
      mocks.rpc.mockImplementation(async (name: string) => ({
        data: name === 'get_wallet_transactions_with_permissions' ? data : [],
        error: null,
      }));

    it('continues after the exact row', async () => {
      mockList(rows);
      const first = await (await getPage('')).json();
      expect(first.nextCursor).toBe(`${time}_${time}_${id(2)}`);

      mocks.privateRpc.mockImplementation(async (name: string) => ({
        data: name === 'get_wallet_transactions_after' ? rows.slice(2) : null,
        error: null,
      }));
      const second = await getPage(
        `&transactionType=income&cursor=${encodeURIComponent(first.nextCursor)}`
      );

      await expect(second.json()).resolves.toMatchObject({
        data: [{ id: id(1) }],
        hasMore: false,
        nextCursor: null,
      });
      expect(mocks.privateRpc).toHaveBeenCalledWith(
        'get_wallet_transactions_after',
        expect.objectContaining({
          p_cursor_created_at: time,
          p_cursor_id: id(2),
          p_cursor_taken_at: time,
          p_limit: 3,
          p_transaction_type: 'income',
          p_user_id: 'user-1',
          p_ws_id: 'ws-1',
        })
      );
    });

    it('uses the list function until the database has the page function', async () => {
      mockList([]);
      mocks.privateRpc.mockResolvedValue({
        data: null,
        error: { code: 'PGRST202' },
      });

      const response = await getPage(
        `&cursor=${encodeURIComponent(`${time}_${time}_${id(2)}`)}`
      );

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_wallet_transactions_with_permissions',
        expect.objectContaining({
          p_cursor_created_at: time,
          p_cursor_taken_at: time,
        })
      );
    });

    it('accepts a cursor without an id from an open page', async () => {
      mockList([]);

      const response = await getPage(
        `&cursor=${encodeURIComponent(`${time}_${time}`)}`
      );

      expect(response.status).toBe(200);
      expect(mocks.privateRpc).not.toHaveBeenCalledWith(
        'get_wallet_transactions_after',
        expect.anything()
      );
    });

    it.each(['soon', `${time}_never`, `${time}_${time}_row-2`])(
      'refuses the cursor %s',
      async (cursor) => {
        const response = await getPage(`&cursor=${encodeURIComponent(cursor)}`);

        expect(response.status).toBe(400);
        expect(mocks.rpc).not.toHaveBeenCalled();
      }
    );
  });
});
