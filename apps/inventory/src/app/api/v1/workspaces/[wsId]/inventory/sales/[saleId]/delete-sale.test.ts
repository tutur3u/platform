import { createDeleteClient } from '@tuturuuu/utils/finance/safe-delete.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createInventoryAuditLog: vi.fn(),
  getInventorySale: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/inventory-core/actor', () => ({
  getInventoryActorContext: async () => ({
    authUserId: 'user',
    workspaceUserId: 'member',
  }),
}));

vi.mock('@tuturuuu/inventory-core/audit', () => ({
  createInventoryAuditLog: mocks.createInventoryAuditLog,
  diffInventoryAuditFields: () => [],
}));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: async () => ({
    ok: true,
    value: {
      permissions: {
        containsPermission: () => true,
        withoutPermission: () => false,
      },
      userId: 'user',
      wsId: 'ws',
    },
  }),
}));

vi.mock('@tuturuuu/inventory-core/commerce/public-storefront', () => ({
  safelyRevalidateWorkspaceStorefronts: vi.fn(),
}));

vi.mock('@tuturuuu/inventory-core/sales-rpc', () => ({
  getInventorySale: mocks.getInventorySale,
}));

const line = {
  amount: 2,
  product_id: 'product',
  unit_id: 'unit',
  warehouse_id: 'warehouse',
};

type Tables = Parameters<typeof createDeleteClient>[0];
type Errors = NonNullable<Parameters<typeof createDeleteClient>[1]>;

/** A sale with one line, one promotion and one payment. */
function setup(extra: Tables = {}, errors: Errors = {}) {
  const tables: Tables = {
    finance_invoice_products: [{ id: 'line', invoice_id: 'sale' }],
    finance_invoice_promotions: [{ id: 'promotion', invoice_id: 'sale' }],
    finance_invoices: [{ id: 'sale', transaction_id: 'pay', ws_id: 'ws' }],
    wallet_transactions: [{ id: 'pay', invoice_id: 'sale', wallet_id: 'cash' }],
    workspace_wallets: [{ id: 'cash', ws_id: 'ws' }],
    ...extra,
  };
  const { client, deleted } = createDeleteClient(tables, errors);
  const history: unknown[] = [];
  const from = (table: string) =>
    Object.assign(client.from(table as 'finance_invoices'), {
      insert: async (rows: unknown[]) => {
        const error = errors[`insert ${table}`] ?? null;
        if (!error) history.push(...rows);
        return { data: null, error };
      },
    });
  mocks.createAdminClient.mockResolvedValue({ ...client, from });
  mocks.getInventorySale.mockImplementation(async () =>
    tables.finance_invoices?.some((row) => row.id === 'sale')
      ? {
          finance_invoice_products: [line],
          id: 'sale',
          notice: 'Coffee',
          transaction_id: 'pay',
        }
      : null
  );
  return { deleted, errors, history };
}

async function deleteSale() {
  const { DELETE } = await import('./route');
  const response = await DELETE(new Request('https://app.example.com'), {
    params: Promise.resolve({ saleId: 'sale', wsId: 'ws' }),
  });
  return { body: await response?.json(), status: response?.status };
}

const refused = { code: '23503', message: 'PAYMENT_HAS_INVOICE' };

describe('deleting an inventory sale', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('deletes the sale in one step and records its stock once', async () => {
    const { deleted, history } = setup();
    await expect(deleteSale()).resolves.toMatchObject({ status: 200 });
    expect(deleted).toEqual(['finance_invoices:sale']);
    expect(history).toEqual([
      expect.objectContaining({ amount: 2, product_id: 'product' }),
    ]);
    expect(mocks.createInventoryAuditLog).toHaveBeenCalledTimes(1);
  });

  it('refuses before any write when another invoice shares the transfer', async () => {
    const { deleted, history } = setup({
      finance_invoices: [
        { id: 'sale', transaction_id: 'pay', ws_id: 'ws' },
        { id: 'other', transaction_id: 'other-pay', ws_id: 'ws' },
      ],
      wallet_transactions: [
        { id: 'pay', invoice_id: 'sale', wallet_id: 'cash' },
        { id: 'other-pay', invoice_id: 'other', wallet_id: 'cash' },
      ],
      workspace_wallet_transfers: [
        { from_transaction_id: 'pay', to_transaction_id: 'other-pay' },
      ],
    });
    await expect(deleteSale()).resolves.toMatchObject({
      body: { code: 'PAYMENT_HAS_INVOICE' },
      status: 409,
    });
    expect(deleted).toEqual([]);
    expect(history).toEqual([]);
    expect(mocks.createInventoryAuditLog).not.toHaveBeenCalled();
  });

  it('refuses before any write when another invoice names its payment', async () => {
    const { deleted, history } = setup({
      finance_invoices: [
        { id: 'sale', transaction_id: null, ws_id: 'ws' },
        { id: 'other', transaction_id: 'pay', ws_id: 'ws' },
      ],
    });
    await expect(deleteSale()).resolves.toMatchObject({ status: 409 });
    expect(deleted).toEqual([]);
    expect(history).toEqual([]);
  });

  it.each([
    [refused, 409],
    [{ code: '23503', message: 'fee_lock_invoice_links' }, 409],
    [{ message: 'connection lost' }, 500],
  ])(
    'changes nothing when the database refuses with %j, and a retry works',
    async (error, status) => {
      const { deleted, errors, history } = setup(
        {},
        { 'delete finance_invoices': error }
      );
      await expect(deleteSale()).resolves.toMatchObject({ status });
      expect(deleted).toEqual([]);
      expect(history).toEqual([]);
      expect(mocks.createInventoryAuditLog).not.toHaveBeenCalled();

      delete errors['delete finance_invoices'];
      await expect(deleteSale()).resolves.toMatchObject({ status: 200 });
      expect(deleted).toEqual(['finance_invoices:sale']);
      expect(history).toHaveLength(1);

      await expect(deleteSale()).resolves.toMatchObject({ status: 404 });
      expect(history).toHaveLength(1);
    }
  );

  it('records nothing when another request deleted the sale first', async () => {
    const { history } = setup({ finance_invoices: [] });
    mocks.getInventorySale.mockResolvedValue({
      finance_invoice_products: [line],
      id: 'sale',
      transaction_id: 'pay',
    });
    await expect(deleteSale()).resolves.toMatchObject({ status: 404 });
    expect(history).toEqual([]);
    expect(mocks.createInventoryAuditLog).not.toHaveBeenCalled();
  });

  it('keeps the sale deleted when only the stock history fails', async () => {
    const { deleted } = setup(
      {},
      { 'insert product_stock_changes': { message: 'connection lost' } }
    );
    await expect(deleteSale()).resolves.toMatchObject({ status: 200 });
    expect(deleted).toEqual(['finance_invoices:sale']);
    expect(mocks.createInventoryAuditLog).toHaveBeenCalledTimes(1);
  });
});
