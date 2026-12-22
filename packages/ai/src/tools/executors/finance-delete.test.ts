import {
  createDeleteClient,
  transferBetween,
} from '@tuturuuu/utils/finance/safe-delete.fixture';
import { describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tools';
import {
  executeDeleteTransactionCategory,
  executeDeleteWallet,
} from './finance';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const owned = () => ({
  transaction_categories: [{ id: 'food', ws_id: 'ws' }],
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
  return { ctx, deleted: caller.deleted };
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
