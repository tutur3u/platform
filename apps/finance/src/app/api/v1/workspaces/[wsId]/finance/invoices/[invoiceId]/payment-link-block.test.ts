import { createDeleteClient } from '@tuturuuu/utils/finance/safe-delete.fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentLinkResponse } from './payment-link-block';

type Tables = Parameters<typeof createDeleteClient>[0];

const everything = ['manage_finance', 'view_inventory_sales'];
const kinds: Array<[code: string, permission: string, tables: Tables]> = [
  [
    'INVOICE_PAYMENT_HAS_DEBT',
    'manage_finance',
    { workspace_debt_loan_transactions: [{ transaction_id: 'pay' }] },
  ],
  [
    'INVOICE_PAYMENT_HAS_TRANSFER',
    'manage_finance',
    { workspace_wallet_transfers: [{ from_transaction_id: 'pay' }] },
  ],
  [
    'INVOICE_PAYMENT_HAS_TRANSFER',
    'manage_finance',
    { workspace_wallet_transfers: [{ to_transaction_id: 'second' }] },
  ],
  [
    'INVOICE_PAYMENT_HAS_SALE',
    'view_inventory_sales',
    { inventory_checkout_sessions: [{ finance_transaction_id: 'pay' }] },
  ],
  [
    'INVOICE_PAYMENT_HAS_SALE',
    'view_inventory_sales',
    { inventory_finance_entries: [{ wallet_transaction_id: 'pay' }] },
  ],
];

describe('paymentLinkResponse', () => {
  afterEach(() => vi.restoreAllMocks());

  const ask = (
    tables: Tables,
    granted = everything,
    errors?: Parameters<typeof createDeleteClient>[1]
  ) =>
    paymentLinkResponse({
      invoiceId: 'invoice',
      permissions: {
        withoutPermission: (permission) => !granted.includes(permission),
      },
      sbAdmin: createDeleteClient(
        {
          finance_invoices: [
            { id: 'invoice', transaction_id: 'pay', ws_id: 'ws' },
          ],
          wallet_transactions: [{ id: 'second', invoice_id: 'invoice' }],
          ...tables,
        },
        errors
      ).client,
      wsId: 'ws',
    });

  it.each(kinds)(
    'answers %s to people with %s (case %#)',
    async (code, permission, tables) => {
      const response = await ask(tables, [permission]);
      expect(response?.status).toBe(409);
      await expect(response?.json()).resolves.toMatchObject({ code });
    }
  );

  it.each(kinds)(
    'does not say %s without %s (case %#)',
    async (_code, permission, tables) => {
      const others = everything.filter((id) => id !== permission);
      await expect(ask(tables, others)).resolves.toBeNull();
      await expect(ask(tables, [])).resolves.toBeNull();
    }
  );

  it('says nothing about other payments or workspaces', async () => {
    const debt = (id: string) => ({
      workspace_debt_loan_transactions: [{ transaction_id: id }],
    });
    await expect(ask(debt('unrelated'))).resolves.toBeNull();
    await expect(
      ask({
        ...debt('pay'),
        finance_invoices: [
          { id: 'invoice', transaction_id: 'pay', ws_id: 'other' },
        ],
      })
    ).resolves.toBeNull();
  });

  it('falls back to the general answer when a lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      ask({}, everything, {
        'select workspace_debt_loan_transactions': { message: 'offline' },
      })
    ).resolves.toBeNull();
  });
});
