import {
  createDeleteClient,
  transferBetween,
} from '@tuturuuu/utils/finance/safe-delete.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinanceRouteAuthContext } from './request-access';

const mocks = vi.hoisted(() => ({ getPermissions: vi.fn() }));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  getWorkspaceConfig: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

const request = () =>
  new Request('https://example.test/api', { method: 'DELETE' });

function authContext(
  tables: Record<string, Record<string, unknown>[]>,
  errors?: Parameters<typeof createDeleteClient>[1]
) {
  const { client, deleted } = createDeleteClient(tables, errors);
  return {
    auth: {
      sbAdmin: client,
      supabase: client,
      user: { id: 'user' },
    } as FinanceRouteAuthContext,
    deleted,
  };
}

beforeEach(() => {
  mocks.getPermissions.mockResolvedValue({
    withoutPermission: () => false,
    wsId: 'ws',
  });
});

describe('DELETE transaction category', () => {
  const category = { id: 'food', ws_id: 'ws' };

  async function remove(tables: Record<string, Record<string, unknown>[]>) {
    const { DELETE } =
      await import('./transactions/categories/categoryId/route.js');
    const { auth, deleted } = authContext({
      transaction_categories: [category],
      ...tables,
    });
    const params = Promise.resolve({ categoryId: 'food', wsId: 'ws' });
    return { deleted, response: await DELETE(request(), { params }, auth) };
  }

  it('answers 409 with a code and a plain message while it is used', async () => {
    const { deleted, response } = await remove({
      finance_invoices: [{ category_id: 'food', id: 'invoice' }],
    });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'TRANSACTION_CATEGORY_IN_USE',
      message: expect.stringContaining('to another category first'),
    });
    expect(deleted).toEqual([]);
  });

  it('deletes an unused category', async () => {
    const { deleted, response } = await remove({});
    expect(response.status).toBe(200);
    expect(deleted).toEqual(['transaction_categories:food']);
  });

  it('still needs the delete permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: (id: string) => id === 'delete_transactions',
      wsId: 'ws',
    });
    const { deleted, response } = await remove({});
    expect(response.status).toBe(403);
    expect(deleted).toEqual([]);
  });
});

describe('DELETE wallet', () => {
  async function remove(
    transfers: Record<string, unknown>[],
    tables: Record<string, Record<string, unknown>[]> = {}
  ) {
    const { DELETE } = await import('./wallets/walletId/route.js');
    const { auth, deleted } = authContext({
      ...tables,
      workspace_wallet_transfers: transfers,
      workspace_wallets: [{ id: 'cash', ws_id: 'ws' }],
    });
    const params = Promise.resolve({ walletId: 'cash', wsId: 'ws' });
    return { deleted, response: await DELETE(request(), { params }, auth) };
  }

  it('answers 409 and points to archiving when it has a transfer', async () => {
    const { deleted, response } = await remove([
      transferBetween('cash', 'bank'),
    ]);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'WALLET_HAS_TRANSFERS',
      message: expect.stringContaining('Archive it instead'),
    });
    expect(deleted).toEqual([]);
  });

  it('names a debt payment only to people who manage finance', async () => {
    const debt = {
      wallet_transactions: [{ id: 'pay', wallet_id: 'cash' }],
      workspace_debt_loan_transactions: [
        { debt: { ws_id: 'ws' }, id: 'link', transaction_id: 'pay' },
      ],
      workspace_role_members: [
        { role_id: 'role', user_id: 'user', workspace_roles: { ws_id: 'ws' } },
      ],
      workspace_role_wallet_whitelist: [{ role_id: 'role', wallet_id: 'cash' }],
    };
    const manager = await remove([], debt);
    await expect(manager.response.json()).resolves.toMatchObject({
      code: 'WALLET_HAS_DEBT_PAYMENTS',
    });

    mocks.getPermissions.mockResolvedValue({
      withoutPermission: (id: string) => id === 'manage_finance',
      wsId: 'ws',
    });
    const member = await remove([], debt);
    expect(member.response.status).toBe(409);
    const answer = await member.response.json();
    expect(answer.code).toBe('WALLET_IN_USE');
    expect(JSON.stringify(answer)).not.toMatch(/debt|loan|sepay/i);
    expect(member.deleted).toEqual([]);
  });

  it('deletes a wallet without transfers', async () => {
    const { deleted, response } = await remove([]);
    expect(response.status).toBe(200);
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });
});

describe('DELETE transaction', () => {
  const transactionId = '33333333-3333-4333-8333-333333333333';

  async function remove(
    invoices: Record<string, unknown>[],
    errors?: Parameters<typeof createDeleteClient>[1],
    transfers: Record<string, unknown>[] = [],
    otherSides: Record<string, unknown>[] = []
  ) {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { deleteTransaction } =
      await import('./transactions/transactionId/route.js');
    const { auth, deleted } = authContext(
      {
        finance_invoices: invoices,
        wallet_transactions: [
          { id: transactionId, invoice_id: null, wallet_id: 'cash' },
          ...otherSides,
        ],
        workspace_wallet_transfers: transfers,
        workspace_wallets: [{ id: 'cash', ws_id: 'ws' }],
      },
      errors
    );
    const onDeleteFiles = vi.fn();
    const response = await deleteTransaction(
      request(),
      { params: Promise.resolve({ transactionId, wsId: 'ws' }) },
      { authContext: auth, onDeleteFiles }
    );
    return { deleted, onDeleteFiles, response };
  }

  it('keeps the payment of an invoice and its files', async () => {
    const { deleted, onDeleteFiles, response } = await remove([
      { id: 'invoice', transaction_id: transactionId, ws_id: 'ws' },
    ]);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'PAYMENT_HAS_INVOICE',
      invoiceId: 'invoice',
      message: expect.stringContaining('Open the invoice'),
    });
    expect(onDeleteFiles).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });

  it('keeps a transfer and its files when the other side pays an invoice', async () => {
    const { deleted, onDeleteFiles, response } = await remove(
      [{ id: 'invoice', transaction_id: 'other-side', ws_id: 'ws' }],
      undefined,
      [{ from_transaction_id: transactionId, to_transaction_id: 'other-side' }],
      [{ id: 'other-side', invoice_id: null, wallet_id: 'cash' }]
    );
    expect(response.status).toBe(409);
    // Only the invoice of the requested side is named.
    await expect(response.json()).resolves.toEqual({
      code: 'PAYMENT_HAS_INVOICE',
      message: expect.any(String),
    });
    expect(onDeleteFiles).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });

  it('does not name the invoice to people who may not view invoices', async () => {
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: (id: string) => id === 'view_invoices',
      wsId: 'ws',
    });
    const { response } = await remove([
      { id: 'invoice', transaction_id: transactionId, ws_id: 'ws' },
    ]);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'PAYMENT_HAS_INVOICE',
      message: expect.any(String),
    });
  });

  it('keeps the payment and its files when the check fails', async () => {
    const { deleted, onDeleteFiles, response } = await remove([], {
      'select finance_invoices': { message: 'connection lost' },
    });
    expect(response.status).toBe(503);
    expect(onDeleteFiles).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });

  it('keeps the files when the database refuses the delete', async () => {
    const { onDeleteFiles, response } = await remove([], {
      'delete wallet_transactions': {
        code: '23503',
        message: 'PAYMENT_HAS_INVOICE',
      },
    });
    expect(response.status).toBe(409);
    expect(onDeleteFiles).not.toHaveBeenCalled();
  });

  it('deletes a payment without an invoice', async () => {
    const { deleted, onDeleteFiles, response } = await remove([]);
    expect(response.status).toBe(200);
    expect(deleted).toEqual([`wallet_transactions:${transactionId}`]);
    expect(onDeleteFiles).toHaveBeenCalledOnce();
  });
});
