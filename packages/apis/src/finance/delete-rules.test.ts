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

function authContext(tables: Record<string, Record<string, unknown>[]>) {
  const { client, deleted } = createDeleteClient(tables);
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
  async function remove(transfers: Record<string, unknown>[]) {
    const { DELETE } = await import('./wallets/walletId/route.js');
    const { auth, deleted } = authContext({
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

  it('deletes a wallet without transfers', async () => {
    const { deleted, response } = await remove([]);
    expect(response.status).toBe(200);
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });
});
