import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  denied: new Set<string>(),
  existing: [] as Record<string, unknown>[],
  invoiceCurrency: vi.fn(),
  linkedAccess: vi.fn(),
  paymentCurrency: vi.fn(),
  upsert: vi.fn(),
}));

const WALLET = '11111111-1111-4111-8111-111111111111';
const INVOICE = '33333333-3333-4333-8333-333333333333';
const TRANSACTION = '22222222-2222-4222-8222-222222222222';

vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: async () => {
    const rows = (data: unknown[]) => {
      const query = {
        eq: () => query,
        in: () => query,
        select: () => query,
        upsert: mocks.upsert,
      };
      Object.defineProperty(query, 'then', {
        value: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data, error: null }).then(resolve),
      });
      return query;
    };
    return {
      admin: {
        from: () => rows(mocks.existing),
        schema: () => ({ from: () => rows([{ id: WALLET }]) }),
      },
      user: { id: 'user-1' },
    };
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) => !mocks.denied.has(permission),
    withoutPermission: (permission: string) => mocks.denied.has(permission),
    wsId: 'ws-1',
  }),
}));
vi.mock('@tuturuuu/apis/finance/transfers/linked-transaction-access', () => ({
  validateLinkedTransactionAccess: mocks.linkedAccess,
}));
vi.mock('@tuturuuu/apis/finance/invoices/currency-change', () => ({
  refuseInvoiceLinkCurrency: mocks.invoiceCurrency,
  refusePaymentCurrencyChange: mocks.paymentCurrency,
}));

import { PUT } from './route';

const save = (fields = {}) =>
  PUT(
    new Request('http://localhost/wallets/transactions/migrate', {
      body: JSON.stringify({
        transactions: [
          { amount: 5, id: TRANSACTION, wallet_id: WALLET, ...fields },
        ],
      }),
      method: 'PUT',
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );

describe('transaction bulk save', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.denied.clear();
    mocks.existing = [{ id: TRANSACTION, wallet_id: WALLET }];
    mocks.invoiceCurrency.mockResolvedValue(null);
    mocks.linkedAccess.mockResolvedValue(null);
    mocks.paymentCurrency.mockResolvedValue(null);
    mocks.upsert.mockResolvedValue({ error: null });
  });

  it('saves rows the member may change', async () => {
    expect((await save()).status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledOnce();
  });

  it('saves nothing when a row is a transfer out of reach', async () => {
    mocks.linkedAccess.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await save()).status).toBe(403);
    expect(mocks.linkedAccess).toHaveBeenCalledWith(
      expect.objectContaining({ normalizedWsId: 'ws-1' }),
      [TRANSACTION],
      'update'
    );
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('saves nothing when an invoice payment would change currency', async () => {
    mocks.paymentCurrency.mockResolvedValue(
      new Response(null, { status: 409 })
    );
    expect((await save()).status).toBe(409);
    expect(mocks.paymentCurrency).toHaveBeenCalledWith(
      expect.anything(),
      'ws-1',
      [
        {
          currentWalletId: WALLET,
          transactionId: TRANSACTION,
          walletId: WALLET,
        },
      ]
    );
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('saves nothing when a row joins an invoice in another currency', async () => {
    mocks.invoiceCurrency.mockResolvedValue(
      new Response(null, { status: 409 })
    );
    expect((await save({ invoice_id: INVOICE })).status).toBe(409);
    expect(mocks.invoiceCurrency).toHaveBeenCalledWith(
      expect.anything(),
      'ws-1',
      [{ invoiceId: INVOICE, walletId: WALLET }]
    );
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('leaves the invoice a row already has', async () => {
    mocks.existing = [
      { id: TRANSACTION, invoice_id: INVOICE, wallet_id: WALLET },
    ];
    expect((await save({ invoice_id: INVOICE })).status).toBe(200);
    expect(mocks.invoiceCurrency).toHaveBeenCalledWith(
      expect.anything(),
      'ws-1',
      []
    );
  });

  it('saves nothing over a confidential row without its permission', async () => {
    mocks.denied.add('update_confidential_transactions');
    mocks.existing = [
      { id: TRANSACTION, is_amount_confidential: true, wallet_id: WALLET },
    ];
    expect((await save()).status).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
