import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  getWorkspaceConfig: vi.fn(),
  creditWalletIn: vi.fn(),
  creditWalletSelect: vi.fn(),
  creditWalletUpsert: vi.fn(),
  privateRpc: vi.fn(),
  privateWalletSingle: vi.fn(),
  privateWalletInsert: vi.fn(),
  roleMembersEq: vi.fn(),
  roleMembersWorkspaceEq: vi.fn(),
  walletEq: vi.fn(),
  walletIn: vi.fn(),
  walletOrder: vi.fn(),
  walletSelect: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceConfig: (...args: Parameters<typeof mocks.getWorkspaceConfig>) =>
    mocks.getWorkspaceConfig(...args),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

describe('wallets route', () => {
  const withPermissions = (granted: string[]) => ({
    withoutPermission: vi.fn(
      (permission: string) => !granted.includes(permission)
    ),
  });

  const createAdminClient = () => ({
    schema: vi.fn((schema: string) => {
      if (schema !== 'private') {
        throw new Error(`Unexpected schema: ${schema}`);
      }

      return {
        rpc: mocks.privateRpc,
        from: vi.fn((table: string) => {
          if (table === 'workspace_wallets') {
            return {
              select: vi.fn((columns: string) => {
                mocks.walletSelect(columns);
                return {
                  eq: mocks.walletEq,
                };
              }),
              insert: mocks.privateWalletInsert,
            };
          }

          throw new Error(`Unexpected private table: ${table}`);
        }),
      };
    }),
    from: vi.fn((table: string) => {
      if (table === 'workspace_role_members') {
        return {
          select: vi.fn().mockReturnValue({
            eq: mocks.roleMembersEq,
          }),
        };
      }

      if (table === 'credit_wallets') {
        return {
          select: vi.fn((columns: string) => {
            mocks.creditWalletSelect(columns);
            return {
              in: mocks.creditWalletIn,
            };
          }),
          upsert: mocks.creditWalletUpsert,
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.roleMembersEq.mockReturnValue({
      eq: mocks.roleMembersWorkspaceEq,
    });
    mocks.roleMembersWorkspaceEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.creditWalletIn.mockResolvedValue({
      data: [
        {
          limit: 5000,
          payment_date: 15,
          statement_date: 1,
          wallet_id: '11111111-1111-4111-8111-111111111111',
        },
      ],
      error: null,
    });
    mocks.creditWalletUpsert.mockResolvedValue({
      data: null,
      error: null,
    });
    mocks.privateWalletSingle.mockResolvedValue({
      data: {
        id: 'wallet-created',
      },
      error: null,
    });
    mocks.privateWalletInsert.mockReturnValue({
      select: vi.fn(() => ({
        single: mocks.privateWalletSingle,
      })),
    });
    mocks.privateRpc.mockResolvedValue({
      data: [
        {
          audited_balance: 1200,
          checkpoint_ledger_balance: 1200,
          latest_actual_balance: 1200,
          latest_checked_at: '2026-06-11T00:00:00.000Z',
          latest_checkpoint_id: 'checkpoint-1',
          ledger_balance: 1200,
          post_checkpoint_delta: 0,
          post_checkpoint_transaction_count: 0,
          status: 'clean',
          variance: 0,
          wallet_id: '11111111-1111-4111-8111-111111111111',
        },
      ],
      error: null,
    });
    mocks.walletEq.mockReturnValue({
      in: mocks.walletIn,
      order: mocks.walletOrder,
    });
    mocks.walletIn.mockReturnValue({
      order: mocks.walletOrder,
    });
    mocks.walletOrder.mockImplementation(async () => {
      const selectedColumns = mocks.walletSelect.mock.calls.at(-1)?.[0];

      return {
        data:
          selectedColumns === 'id,name,type,currency,icon,image_src,archived_at'
            ? [
                {
                  currency: 'USD',
                  icon: null,
                  id: '11111111-1111-4111-8111-111111111111',
                  image_src: null,
                  name: 'Default Wallet',
                  type: 'CASH',
                },
              ]
            : [
                {
                  balance: 1200,
                  currency: 'USD',
                  id: '11111111-1111-4111-8111-111111111111',
                  name: 'Default Wallet',
                  type: 'CREDIT',
                },
              ],
        error: null,
      };
    });
  });

  it('returns the default wallet for invoice creators without wallet roles', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue(
      '11111111-1111-4111-8111-111111111111'
    );
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets'),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      {
        currency: 'USD',
        icon: null,
        id: '11111111-1111-4111-8111-111111111111',
        image_src: null,
        name: 'Default Wallet',
        type: 'CASH',
      },
    ]);
    expect(mocks.walletSelect).toHaveBeenCalledWith(
      'id,name,type,currency,icon,image_src,archived_at'
    );
    expect(mocks.walletIn).toHaveBeenCalledWith('id', [
      '11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('returns all wallets for invoice creators when no default wallet is configured', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue(null);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets'),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.roleMembersEq).not.toHaveBeenCalled();
    expect(mocks.walletSelect).toHaveBeenCalledWith(
      'id,name,type,currency,icon,image_src,archived_at'
    );
    expect(mocks.walletOrder).toHaveBeenCalledWith('name', {
      ascending: true,
    });
  });

  it('returns full wallet fields for finance managers', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue(null);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions([
          'manage_finance',
          'view_confidential_amount',
        ]),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets'),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({
        audit_balance: 1200,
        audit_checkpoint_id: 'checkpoint-1',
        audit_status: 'clean',
        audit_variance: 0,
        balance: 1200,
        limit: 5000,
        payment_date: 15,
        statement_date: 1,
      }),
    ]);
    expect(mocks.walletSelect).toHaveBeenCalledWith('*');
    expect(mocks.creditWalletSelect).toHaveBeenCalledWith(
      'wallet_id, limit, statement_date, payment_date'
    );
    expect(mocks.creditWalletIn).toHaveBeenCalledWith('wallet_id', [
      '11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('returns 400 for malformed wallet create JSON before resolving access', async () => {
    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: '{',
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Malformed JSON request body',
    });
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
  });

  it('requires positive credit metadata for credit wallet creation', async () => {
    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Rewards Card',
          currency: 'USD',
          type: 'CREDIT',
          limit: 0,
          statement_date: 0,
          payment_date: 32,
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        message: 'Invalid wallet data',
        errors: expect.arrayContaining([
          expect.objectContaining({ path: ['limit'] }),
          expect.objectContaining({ path: ['statement_date'] }),
          expect.objectContaining({ path: ['payment_date'] }),
        ]),
      })
    );
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
  });

  it('ignores credit fields for standard wallet creation', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_wallets']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cash',
          currency: 'USD',
          type: 'STANDARD',
          limit: 3000,
          statement_date: 1,
          payment_date: 15,
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.privateWalletInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        currency: 'USD',
        name: 'Cash',
        type: 'STANDARD',
        ws_id: 'ws-1',
      }),
    ]);
    expect(mocks.creditWalletUpsert).not.toHaveBeenCalled();
  });

  it('uses workspace default currency when wallet create omits currency', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue('SGD');
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_wallets']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cash',
          type: 'STANDARD',
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
      'ws-1',
      'DEFAULT_CURRENCY'
    );
    expect(mocks.privateWalletInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        currency: 'SGD',
        name: 'Cash',
        type: 'STANDARD',
        ws_id: 'ws-1',
      }),
    ]);
  });

  it('rejects a replay ID owned by another workspace', async () => {
    mocks.walletEq.mockReturnValue({
      maybeSingle: vi.fn().mockResolvedValue({
        data: { ws_id: 'another-workspace' },
        error: null,
      }),
    });
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_wallets']),
        sbAdmin: createAdminClient(),
        user: { id: 'user-1' },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          id: '12e8cc40-1b85-477d-94a6-6a13f9aa6151',
          name: 'Cash',
          type: 'STANDARD',
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(409);
    expect(mocks.privateWalletInsert).not.toHaveBeenCalled();
  });

  it('rejects unsupported explicit wallet currencies', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_wallets']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cash',
          currency: 'DOGE',
          type: 'STANDARD',
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Unsupported currency',
    });
    expect(mocks.getWorkspaceConfig).not.toHaveBeenCalled();
    expect(mocks.privateWalletInsert).not.toHaveBeenCalled();
  });

  it('upserts credit metadata for credit wallet creation', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_wallets']),
        sbAdmin: createAdminClient(),
        user: {
          id: 'user-1',
        },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Rewards Card',
          currency: 'USD',
          type: 'CREDIT',
          limit: 5000,
          statement_date: 3,
          payment_date: 25,
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.creditWalletUpsert).toHaveBeenCalledWith({
      wallet_id: 'wallet-created',
      statement_date: 3,
      payment_date: 25,
      limit: 5000,
    });
  });
});
