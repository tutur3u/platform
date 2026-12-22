import { beforeEach, describe, expect, it, vi } from 'vitest';

// Route behaviour inside an enabled Invoices module; the gate has its own suite.
vi.mock('@/lib/invoice-route-access');

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/inventory-core/actor', () => ({
  getInventoryActorContext: vi.fn(),
}));
vi.mock('@tuturuuu/inventory-core/audit', () => ({
  createInventoryAuditLog: vi.fn(),
}));

const mocks = {
  canCreateInventorySales: vi.fn(),
  getFinanceRouteContext: vi.fn(),
  getPermissions: vi.fn(),
  getUser: vi.fn(),
  getWorkspaceConfig: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  resolveFinanceRouteAuthContext: vi.fn(),
  publicFrom: vi.fn(),
  privateFrom: vi.fn(),
  sbAdmin: {} as {
    from?: ReturnType<typeof vi.fn>;
    schema?: ReturnType<typeof vi.fn>;
  },
  sessionSupabase: {
    auth: {
      getUser: vi.fn(),
    },
  },
  customerMaybeSingle: vi.fn(),
  walletMaybeSingle: vi.fn(),
};

mocks.sessionSupabase.auth.getUser = mocks.getUser;

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve({})),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: (...args: unknown[]) =>
    mocks.resolveFinanceRouteAuthContext(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof mocks.getPermissions>) =>
    mocks.getPermissions(...args),
  getWorkspace: vi.fn(),
  getWorkspaceConfig: (...args: Parameters<typeof mocks.getWorkspaceConfig>) =>
    mocks.getWorkspaceConfig(...args),
  isPersonalWorkspace: vi.fn(),
  normalizeWorkspaceId: (
    ...args: Parameters<typeof mocks.normalizeWorkspaceId>
  ) => mocks.normalizeWorkspaceId(...args),
}));

vi.mock('@tuturuuu/inventory-core/permissions', () => ({
  canCreateInventorySales: (
    ...args: Parameters<typeof mocks.canCreateInventorySales>
  ) => mocks.canCreateInventorySales(...args),
}));

describe('invoice create route', () => {
  const withPermissions = (granted: string[]) => ({
    withoutPermission: vi.fn(
      (permission: string) => !granted.includes(permission)
    ),
  });

  beforeEach(() => {
    vi.clearAllMocks();

    mocks.normalizeWorkspaceId.mockResolvedValue(
      '00000000-0000-0000-0000-000000000000'
    );
    mocks.canCreateInventorySales.mockReturnValue(true);
    mocks.getWorkspaceConfig.mockResolvedValue(null);
    mocks.getPermissions.mockResolvedValue(withPermissions([]));
    mocks.walletMaybeSingle.mockResolvedValue({
      data: { id: 'wallet-other' },
      error: null,
    });
    mocks.customerMaybeSingle.mockResolvedValue({
      data: { id: 'customer-1' },
      error: null,
    });
    mocks.publicFrom.mockImplementation((table: string) => {
      if (table === 'workspace_users') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: mocks.customerMaybeSingle,
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected public table: ${table}`);
    });
    mocks.privateFrom.mockImplementation((table: string) => {
      if (table === 'workspace_wallets') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: mocks.walletMaybeSingle,
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected private table: ${table}`);
    });
    mocks.sbAdmin = {
      from: mocks.publicFrom,
      schema: vi.fn((schema: string) => {
        if (schema === 'private') {
          return { from: mocks.privateFrom };
        }

        throw new Error(`Unexpected schema: ${schema}`);
      }),
    };
    mocks.getFinanceRouteContext.mockImplementation(async () => ({
      context: {
        normalizedWsId: '00000000-0000-0000-0000-000000000000',
        permissions: await mocks.getPermissions(),
        sbAdmin: mocks.sbAdmin,
        supabase: {},
        user: {
          email: 'agent@example.com',
          id: 'user-1',
        },
      },
    }));
    mocks.resolveFinanceRouteAuthContext.mockResolvedValue({
      user: { id: 'user-1' },
    });
    mocks.getUser.mockResolvedValue({
      data: {
        user: null,
      },
      error: null,
    });
  });

  it('calculates invoice values through the private database RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          allow_promotions: true,
          discount_amount: 10000,
          promotion_code: 'PROMO',
          promotion_description: 'Discount',
          promotion_id: 'promo-1',
          promotion_name: 'Promo',
          promotion_use_ratio: false,
          promotion_value: 10000,
          rounding_applied: 0,
          subtotal: 50000,
          total: 40000,
          values_recalculated: true,
        },
      ],
      error: null,
    });
    const schema = vi.fn(() => ({ rpc }));

    const { getCalculatedInvoiceValuesFromRpc } = await import('./route');

    const result = await getCalculatedInvoiceValuesFromRpc({
      frontendValues: {
        discount_amount: 0,
        subtotal: 50000,
        total: 40000,
      },
      isSubscriptionInvoice: false,
      products: [
        {
          category_id: 'category-1',
          price: 50000,
          product_id: 'product-1',
          quantity: 1,
          unit_id: 'unit-1',
          warehouse_id: 'warehouse-1',
        },
      ],
      promotionId: 'promo-1',
      supabase: { schema },
      walletCurrency: 'VND',
      wsId: '00000000-0000-0000-0000-000000000000',
    });

    expect(schema).toHaveBeenCalledWith('private');
    expect(rpc).toHaveBeenCalledWith('calculate_invoice_values', {
      p_frontend_discount_amount: 0,
      p_frontend_subtotal: 50000,
      p_frontend_total: null,
      p_is_subscription_invoice: false,
      p_products: [
        {
          product_id: 'product-1',
          quantity: 1,
          unit_id: 'unit-1',
          warehouse_id: 'warehouse-1',
        },
      ],
      p_promotion_id: 'promo-1',
      p_ws_id: '00000000-0000-0000-0000-000000000000',
    });
    expect(result).toEqual({
      allowPromotions: true,
      discount_amount: 10000,
      promotion: {
        code: 'PROMO',
        description: 'Discount',
        id: 'promo-1',
        name: 'Promo',
        use_ratio: false,
        value: 10000,
      },
      rounding_applied: 0,
      subtotal: 50000,
      total: 40000,
      values_recalculated: true,
    });
  });

  it('preserves dynamic referral promotion values returned by the private RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          allow_promotions: true,
          discount_amount: 7500,
          promotion_code: 'REF',
          promotion_description: 'Referral Code for Referral System',
          promotion_id: '00000000-0000-4000-8000-000000000001',
          promotion_name: 'Referral',
          promotion_use_ratio: true,
          promotion_value: 15,
          rounding_applied: 0,
          subtotal: 50000,
          total: 42500,
          values_recalculated: false,
        },
      ],
      error: null,
    });
    const schema = vi.fn(() => ({ rpc }));

    const { getCalculatedInvoiceValuesFromRpc } = await import('./route');

    const result = await getCalculatedInvoiceValuesFromRpc({
      frontendValues: {
        discount_amount: 7500,
        subtotal: 50000,
        total: 42500,
      },
      isSubscriptionInvoice: false,
      products: [
        {
          category_id: 'category-1',
          price: 50000,
          product_id: 'product-1',
          quantity: 1,
          unit_id: 'unit-1',
          warehouse_id: 'warehouse-1',
        },
      ],
      promotionId: '00000000-0000-4000-8000-000000000001',
      supabase: { schema },
      walletCurrency: 'VND',
      wsId: '00000000-0000-0000-0000-000000000000',
    });

    expect(result.promotion).toEqual({
      code: 'REF',
      description: 'Referral Code for Referral System',
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Referral',
      use_ratio: true,
      value: 15,
    });
    expect(result.discount_amount).toBe(7500);
    expect(result.values_recalculated).toBe(false);
  });

  it.each([
    ['the exact total', 1_999_500, 1_999_500, 0],
    ['no requested total', undefined, 1_999_500, 0],
    ['the total rounded up', 2_000_000, 2_000_000, 500],
    ['the total rounded down', 1_999_000, 1_999_000, -500],
  ])('charges %s', async (_, requested, total, rounding) => {
    const { getCalculatedInvoiceValuesFromRpc } = await import('./route');
    const rpc = vi.fn().mockResolvedValue({
      data: [{ subtotal: 1_999_500, discount_amount: 0, total: 1_999_500 }],
      error: null,
    });

    await expect(
      getCalculatedInvoiceValuesFromRpc({
        frontendValues: { total: requested },
        products: [],
        supabase: { schema: () => ({ rpc }) },
        walletCurrency: 'VND',
        wsId: 'ws-1',
      })
    ).resolves.toMatchObject({ rounding_applied: rounding, total });
  });

  it.each([1, 0, -2_000_000, 1_999_999, '2000000'])(
    'refuses a requested total of %s on a 2,000,000 product',
    async (requested) => {
      const { getCalculatedInvoiceValuesFromRpc } = await import('./route');
      const { invoiceValuesErrorResponse } = await import('./invoice-values');
      const rpc = vi.fn().mockResolvedValue({
        data: [{ subtotal: 2_000_000, discount_amount: 0, total: 2_000_000 }],
        error: null,
      });

      const error = await getCalculatedInvoiceValuesFromRpc({
        frontendValues: { total: requested as number },
        products: [],
        supabase: { schema: () => ({ rpc }) },
        walletCurrency: 'VND',
        wsId: 'ws-1',
      }).catch((reason: unknown) => reason);

      const response = invoiceValuesErrorResponse(error);
      expect(response?.status).toBe(409);
      await expect(response?.json()).resolves.toMatchObject({
        code: 'INVOICE_TOTAL_MISMATCH',
      });
    }
  );

  it('rejects non-default wallets on create without wallet override permissions', async () => {
    const { POST } = await import('./route');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(withPermissions([]));

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Invoice',
          wallet_id: 'wallet-other',
          products: [
            {
              product_id: 'product-1',
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
              quantity: 1,
              price: 100,
              category_id: 'category-1',
            },
          ],
        }),
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    expect(mocks.resolveFinanceRouteAuthContext).toHaveBeenCalledWith(
      expect.any(Request),
      { targetApp: ['finance', 'platform', 'inventory'] }
    );
    await expect(response.json()).resolves.toEqual({
      message:
        'Insufficient permissions to override the default wallet for new invoices',
    });
    expect(mocks.privateFrom).not.toHaveBeenCalledWith('workspace_wallets');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('rejects promotions when operator-entered prices are requested', async () => {
    const { POST } = await import('./route');

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        body: JSON.stringify({
          content: 'Custom-price sale',
          price_mode: 'custom',
          products: [
            {
              category_id: 'category-1',
              price: 80,
              product_id: 'product-1',
              quantity: 1,
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
            },
          ],
          promotion_id: 'promotion-1',
          wallet_id: 'wallet-other',
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Custom invoice prices cannot be combined with promotions',
    });
    expect(mocks.privateFrom).not.toHaveBeenCalled();
  });

  it('rejects wallets outside the normalized workspace before invoice creation', async () => {
    const { POST } = await import('./route');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['set_finance_wallets_on_create'])
    );
    mocks.walletMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Invoice',
          wallet_id: 'wallet-from-other-workspace',
          products: [
            {
              product_id: 'product-1',
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
              quantity: 1,
              price: 100,
              category_id: 'category-1',
            },
          ],
        }),
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid invoice wallet',
    });
    expect(mocks.privateFrom).toHaveBeenCalledWith('workspace_wallets');
    expect(mocks.walletMaybeSingle).toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('accepts the Inventory revenue default without broad wallet permissions', async () => {
    const { POST } = await import('./route');

    mocks.getWorkspaceConfig.mockImplementation(
      async (_wsId: string, id: string) =>
        id === 'inventory_default_revenue_wallet_id'
          ? 'wallet-other'
          : 'wallet-default'
    );
    mocks.getPermissions.mockResolvedValue(withPermissions([]));

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        body: JSON.stringify({
          content: 'Inventory counter sale',
          products: [
            {
              category_id: 'category-1',
              price: 100,
              product_id: 'product-1',
              quantity: 1,
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
            },
          ],
          wallet_id: 'wallet-other',
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    // The lean route fixture intentionally stops after wallet validation. A
    // 500 here proves the request passed the permission gate and reached the
    // remaining invoice orchestration; the rejection path returns 403 earlier.
    expect(response.status).toBe(500);
    expect(mocks.privateFrom).toHaveBeenCalledWith('workspace_wallets');
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
      '00000000-0000-0000-0000-000000000000',
      'inventory_default_revenue_wallet_id'
    );
  });

  it('rejects customers outside the normalized workspace before invoice creation', async () => {
    const { POST } = await import('./route');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['set_finance_wallets_on_create'])
    );
    mocks.customerMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Invoice',
          customer_id: 'customer-from-other-workspace',
          wallet_id: 'wallet-other',
          products: [
            {
              product_id: 'product-1',
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
              quantity: 1,
              price: 100,
              category_id: 'category-1',
            },
          ],
        }),
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid invoice customer',
    });
    expect(mocks.privateFrom).toHaveBeenCalledWith('workspace_wallets');
    expect(mocks.publicFrom).toHaveBeenCalledWith('workspace_users');
    expect(mocks.customerMaybeSingle).toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('allows create-only wallet override permission to bypass the default wallet lock on create', async () => {
    const { POST } = await import('./route');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['set_finance_wallets_on_create'])
    );

    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/finance/invoices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Invoice',
          wallet_id: 'wallet-other',
          products: [
            {
              product_id: 'product-1',
              unit_id: 'unit-1',
              warehouse_id: 'warehouse-1',
              quantity: 1,
              price: 100,
              category_id: 'category-1',
            },
          ],
        }),
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      message: 'Internal server error',
    });
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
