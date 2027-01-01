import { describe, expect, it, vi } from 'vitest';

vi.mock('../invoice-wallet', () => ({
  validateInvoiceWallet: async () => ({ currency: 'VND', ok: true }),
}));

import { validateSubscriptionReferences } from './workspace-references';

const WS_ID = 'ws-1';
const rows: Record<string, { id: string; ws_id: string }[]> = {
  inventory_units: [
    { id: 'unit-1', ws_id: WS_ID },
    { id: 'unit-2', ws_id: 'ws-2' },
  ],
  inventory_warehouses: [
    { id: 'warehouse-1', ws_id: WS_ID },
    { id: 'warehouse-2', ws_id: 'ws-2' },
  ],
  workspace_user_groups: [{ id: 'group-1', ws_id: WS_ID }],
};

const from = (table: string) => {
  let wanted: string[] = [];
  const query = {
    eq: async (_column: string, wsId: string) => ({
      data: (rows[table] ?? []).filter(
        (row) => wanted.includes(row.id) && row.ws_id === wsId
      ),
      error: null,
    }),
    in: (_column: string, ids: string[]) => {
      wanted = ids;
      return query;
    },
    select: () => query,
  };
  return query;
};

const validate = (products: { unit_id: string; warehouse_id: string }[]) =>
  validateSubscriptionReferences(
    { from, schema: () => ({ from }) } as unknown as Parameters<
      typeof validateSubscriptionReferences
    >[0],
    WS_ID,
    'wallet-1',
    ['group-1'],
    products
  );

describe('validateSubscriptionReferences', () => {
  it('accepts units and warehouses of the workspace', async () => {
    const product = { unit_id: 'unit-1', warehouse_id: 'warehouse-1' };

    await expect(validate([product, product])).resolves.toEqual({
      walletCurrency: 'VND',
    });
  });

  it.each([
    ['unit', { unit_id: 'unit-2', warehouse_id: 'warehouse-1' }],
    ['warehouse', { unit_id: 'unit-1', warehouse_id: 'warehouse-2' }],
  ])('answers 400 for a %s outside the workspace', async (_name, product) => {
    const result = await validate([
      { unit_id: 'unit-1', warehouse_id: 'warehouse-1' },
      product,
    ]);

    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(400);
  });
});
