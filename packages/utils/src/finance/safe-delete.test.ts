import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteUnusedTransactionCategory,
  deleteWalletWithoutTransfers,
} from './safe-delete';
import { createDeleteClient, transferBetween } from './safe-delete.fixture';

const failure = { message: 'connection lost' };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('deleteUnusedTransactionCategory', () => {
  const category = { id: 'food', ws_id: 'ws' };

  function run(
    tables: Parameters<typeof createDeleteClient>[0],
    errors?: Parameters<typeof createDeleteClient>[1]
  ) {
    const { client, deleted } = createDeleteClient(
      { transaction_categories: [category], ...tables },
      errors
    );
    return deleteUnusedTransactionCategory({
      categoryId: 'food',
      db: client,
      sbAdmin: client,
      wsId: 'ws',
    }).then((result) => ({ deleted, result }));
  }

  it('deletes a category that only other records use', async () => {
    const { deleted, result } = await run({
      finance_budgets: [{ category_id: 'rent', id: 'b' }],
      finance_invoices: [{ category_id: 'rent', id: 'i' }],
      wallet_transactions: [{ category_id: null, id: 't' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual(['transaction_categories:food']);
  });

  it.each(['wallet_transactions', 'finance_invoices', 'finance_budgets'])(
    'keeps a category used only in %s',
    async (table) => {
      const { deleted, result } = await run({
        [table]: [{ category_id: 'food', id: 'secret-row' }],
      });
      expect(result).toMatchObject({
        code: 'TRANSACTION_CATEGORY_IN_USE',
        status: 409,
      });
      expect(JSON.stringify(result)).not.toContain('secret-row');
      expect(deleted).toEqual([]);
    }
  );

  it.each([
    'transaction_categories',
    'wallet_transactions',
    'finance_invoices',
    'finance_budgets',
  ])('keeps the category when %s cannot be read', async (table) => {
    const { deleted, result } = await run({}, { [`select ${table}`]: failure });
    expect(result).toMatchObject({ code: 'DELETE_CHECK_FAILED', status: 503 });
    expect(deleted).toEqual([]);
  });

  it('checks with the service client and deletes with the caller client', async () => {
    const caller = createDeleteClient({ transaction_categories: [category] });
    const service = createDeleteClient({
      transaction_categories: [category],
      wallet_transactions: [{ category_id: 'food', id: 't' }],
    });
    const input = { categoryId: 'food', db: caller.client, wsId: 'ws' };

    await expect(
      deleteUnusedTransactionCategory({ ...input, sbAdmin: service.client })
    ).resolves.toMatchObject({ status: 409 });
    expect(caller.deleted).toEqual([]);

    await expect(
      deleteUnusedTransactionCategory({ ...input, sbAdmin: caller.client })
    ).resolves.toBeNull();
    expect(caller.deleted).toEqual(['transaction_categories:food']);
    expect(service.deleted).toEqual([]);
  });

  it('says nothing about a category of another workspace', async () => {
    const { deleted, result } = await run({
      transaction_categories: [{ id: 'food', ws_id: 'other' }],
      wallet_transactions: [{ category_id: 'food', id: 't' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual([]);
  });

  it('reports a delete the database refuses', async () => {
    const refused = (code: string) =>
      run({}, { 'delete transaction_categories': { ...failure, code } });
    expect((await refused('23503')).result?.status).toBe(409);
    expect((await refused('XX000')).result).toEqual({
      code: 'DELETE_FAILED',
      message: 'Error deleting transaction category',
      status: 500,
    });
  });
});

describe('deleteWalletWithoutTransfers', () => {
  const wallet = { id: 'cash', ws_id: 'ws' };

  async function run(
    transfers: Record<string, unknown>[],
    errors?: Parameters<typeof createDeleteClient>[1],
    wallets = [wallet]
  ) {
    const { client, deleted } = createDeleteClient(
      { workspace_wallet_transfers: transfers, workspace_wallets: wallets },
      errors
    );
    const result = await deleteWalletWithoutTransfers({
      db: client,
      sbAdmin: client,
      walletId: 'cash',
      wsId: 'ws',
    });
    return { deleted, result };
  }

  it.each([
    ['no transfers', []],
    ['transfers between other wallets', [transferBetween('bank', 'card')]],
    ['a transfer inside the wallet', [transferBetween('cash', 'cash')]],
  ])('deletes a wallet with %s', async (_name, transfers) => {
    const { deleted, result } = await run(transfers);
    expect(result).toBeNull();
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });

  it.each([
    ['sent', transferBetween('cash', 'hidden-wallet')],
    ['received', transferBetween('hidden-wallet', 'cash')],
  ])('keeps a wallet that %s a transfer', async (_name, transfer) => {
    const { deleted, result } = await run([transfer]);
    expect(result).toMatchObject({ code: 'WALLET_HAS_TRANSFERS', status: 409 });
    expect(result?.message).toContain('Archive');
    expect(JSON.stringify(result)).not.toContain('hidden-wallet');
    expect(deleted).toEqual([]);
  });

  it.each(['workspace_wallets', 'workspace_wallet_transfers'])(
    'keeps the wallet when %s cannot be read',
    async (table) => {
      const { deleted, result } = await run([], {
        [`select ${table}`]: failure,
      });
      expect(result).toMatchObject({
        code: 'DELETE_CHECK_FAILED',
        status: 503,
      });
      expect(deleted).toEqual([]);
    }
  );

  it('says nothing about a wallet of another workspace', async () => {
    const { deleted, result } = await run(
      [transferBetween('cash', 'bank')],
      {},
      [{ id: 'cash', ws_id: 'other' }]
    );
    expect(result).toBeNull();
    expect(deleted).toEqual([]);
  });
});
