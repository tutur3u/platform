import {
  createDeleteClient,
  transferBetween,
} from '@tuturuuu/utils/finance/safe-delete.fixture';
import { describe, expect, it, vi } from 'vitest';
import { financeToolDefinitions } from '../definitions/finance';
import type { MiraToolContext } from '../mira-tools';
import {
  executeDeleteTransaction,
  executeDeleteTransactionCategory,
  executeDeleteWallet,
} from './finance';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const owned = () => ({
  transaction_categories: [{ id: 'food', ws_id: 'ws' }],
  wallet_transactions: [{ id: 'pay', invoice_id: null, wallet_id: 'cash' }],
  workspace_wallets: [{ id: 'cash', ws_id: 'ws' }],
});

/** The caller sees only its own rows; the service client also sees `hidden`. */
function setup(
  hidden: Record<string, Record<string, unknown>[]> = {},
  errors?: Parameters<typeof createDeleteClient>[1]
) {
  const caller = createDeleteClient(owned());
  const service = createDeleteClient({ ...owned(), ...hidden }, errors);
  const ctx = {
    adminSupabase: service.client,
    supabase: caller.client,
    userId: 'user',
    wsId: 'ws',
  } as MiraToolContext;
  return { ctx, deleted: caller.deleted, deletedByService: service.deleted };
}

describe('delete_transaction_category', () => {
  const run = (ctx: MiraToolContext) =>
    executeDeleteTransactionCategory({ categoryId: 'food' }, ctx);

  it('refuses a category used in a wallet the caller cannot see', async () => {
    const { ctx, deleted } = setup({
      wallet_transactions: [{ category_id: 'food', id: 't' }],
    });
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('still in use'),
    });
    expect(deleted).toEqual([]);
  });

  it('refuses when the check fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { ctx, deleted } = setup(
      {},
      { 'select finance_invoices': { message: 'connection lost' } }
    );
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('nothing was deleted'),
    });
    expect(deleted).toEqual([]);
  });

  it('deletes an unused category', async () => {
    const { ctx, deleted } = setup();
    await expect(run(ctx)).resolves.toMatchObject({ success: true });
    expect(deleted).toEqual(['transaction_categories:food']);
  });
});

describe('delete_wallet', () => {
  const run = (ctx: MiraToolContext) =>
    executeDeleteWallet({ walletId: 'cash' }, ctx);

  it('refuses a wallet with a transfer the caller cannot see', async () => {
    const { ctx, deleted } = setup({
      workspace_wallet_transfers: [transferBetween('hidden', 'cash')],
    });
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('transfers with another wallet'),
    });
    expect(deleted).toEqual([]);
  });

  it('deletes a wallet without transfers', async () => {
    const { ctx, deleted } = setup();
    await expect(run(ctx)).resolves.toMatchObject({ success: true });
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });
});

describe('delete_transaction', () => {
  const run = (ctx: MiraToolContext, transactionId = 'pay') =>
    executeDeleteTransaction({ transactionId }, ctx);
  const invoice = { finance_invoices: [{ id: 'i', transaction_id: 'pay' }] };

  it('refuses the payment of an invoice the caller cannot see', async () => {
    const { ctx, deletedByService: deleted } = setup(invoice);
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('belongs to an invoice'),
    });
    expect(deleted).toEqual([]);
  });

  it('refuses when the check fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { ctx, deletedByService: deleted } = setup(
      {},
      { 'select finance_invoices': { message: 'connection lost' } }
    );
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('nothing was deleted'),
    });
    expect(deleted).toEqual([]);
  });

  it('refuses a transfer whose other side pays an invoice', async () => {
    const { ctx, deletedByService: deleted } = setup({
      finance_invoices: [{ id: 'i', transaction_id: 'other-side' }],
      workspace_wallet_transfers: [
        { from_transaction_id: 'other-side', to_transaction_id: 'pay' },
      ],
      wallet_transactions: [
        ...owned().wallet_transactions,
        { id: 'other-side', invoice_id: null, wallet_id: 'cash' },
      ],
    });
    await expect(run(ctx)).resolves.toEqual({
      error: expect.stringContaining('belongs to an invoice'),
    });
    expect(deleted).toEqual([]);
  });

  it('says nothing about a transaction the caller cannot see', async () => {
    const { ctx } = setup({
      finance_invoices: [{ id: 'i', transaction_id: 'hidden' }],
    });
    await expect(run(ctx, 'hidden')).resolves.toEqual({
      error: 'Transaction not found in current workspace',
    });
  });

  it('deletes a transaction without an invoice', async () => {
    const { ctx, deletedByService: deleted } = setup();
    await expect(run(ctx)).resolves.toEqual({
      message: 'Transaction pay deleted',
      success: true,
    });
    expect(deleted).toEqual(['wallet_transactions:pay']);
  });

  it('names both sides of a deleted transfer', async () => {
    const { ctx } = setup({
      workspace_wallet_transfers: [
        { from_transaction_id: 'other-side', to_transaction_id: 'pay' },
      ],
      wallet_transactions: [
        ...owned().wallet_transactions,
        { id: 'other-side', invoice_id: null, wallet_id: 'cash' },
      ],
    });
    await expect(run(ctx)).resolves.toEqual({
      message: expect.stringMatching(/both wallets.*pay.*other-side/),
      success: true,
    });
  });

  it('tells the assistant what a delete removes', () => {
    const { description } = financeToolDefinitions.delete_transaction;
    expect(description).toContain('other wallet');
    expect(description).toContain('debt or loan');
    expect(description).toContain('before you call it');
  });
});
