import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type FinanceDeleteFailure = {
  code:
    | 'TRANSACTION_CATEGORY_IN_USE'
    | 'WALLET_HAS_TRANSFERS'
    | 'DELETE_CHECK_FAILED'
    | 'DELETE_FAILED';
  message: string;
  status: 409 | 500 | 503;
};

type DeleteInput = {
  /** Client that performs the delete. */
  db: TypedSupabaseClient;
  /**
   * Service-role client for the checks. The database cascades past row level
   * security, so a check limited to what the caller can see is not enough.
   */
  sbAdmin: TypedSupabaseClient;
  wsId: string;
};

type Lookup = PromiseLike<{ data: unknown[] | null; error: unknown }>;

// The messages stay the same whatever was found, so they say nothing about
// records the caller cannot see.
const CATEGORY_IN_USE: FinanceDeleteFailure = {
  code: 'TRANSACTION_CATEGORY_IN_USE',
  message:
    "This category is still in use, so it can't be deleted. Move its transactions, invoices and budgets to another category first. Some may be in wallets you can't see.",
  status: 409,
};

const WALLET_HAS_TRANSFERS: FinanceDeleteFailure = {
  code: 'WALLET_HAS_TRANSFERS',
  message:
    "This wallet has transfers with another wallet, so it can't be deleted. Archive it instead.",
  status: 409,
};

function checkFailed(subject: 'category' | 'wallet'): FinanceDeleteFailure {
  return {
    code: 'DELETE_CHECK_FAILED',
    message: `Couldn't check whether this ${subject} can be deleted, so nothing was deleted. Try again later.`,
    status: 503,
  };
}

function deleteFailed(message: string): FinanceDeleteFailure {
  return { code: 'DELETE_FAILED', message, status: 500 };
}

/** True when any lookup finds a row. Throws unless every lookup succeeded. */
async function anyRow(lookups: Lookup[]): Promise<boolean> {
  const results = await Promise.all(lookups);
  for (const { data, error } of results) {
    if (error || !data) throw error ?? new Error('Lookup returned no result');
  }
  return results.some(({ data }) => (data?.length ?? 0) > 0);
}

/**
 * Deletes a transaction category that nothing uses. Returns null on success,
 * and also when the workspace has no such category.
 *
 * Transactions, invoices and budgets are the tables that cascade from
 * `transaction_categories`; add any new one here.
 */
export async function deleteUnusedTransactionCategory({
  categoryId,
  db,
  sbAdmin,
  wsId,
}: DeleteInput & { categoryId: string }): Promise<FinanceDeleteFailure | null> {
  try {
    const exists = await anyRow([
      sbAdmin
        .from('transaction_categories')
        .select('id')
        .eq('id', categoryId)
        .eq('ws_id', wsId)
        .limit(1),
    ]);
    if (!exists) return null;

    const inUse = await anyRow([
      sbAdmin
        .from('wallet_transactions')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
      sbAdmin
        .from('finance_invoices')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
      sbAdmin
        .from('finance_budgets')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
    ]);
    if (inUse) return CATEGORY_IN_USE;
  } catch (error) {
    console.error('Failed to check transaction category usage', error);
    return checkFailed('category');
  }

  const { error } = await db
    .from('transaction_categories')
    .delete()
    .eq('id', categoryId)
    .eq('ws_id', wsId);
  if (!error) return null;

  console.error('Failed to delete transaction category', error);
  // A table that refuses the delete instead of cascading also uses it.
  return error.code === '23503'
    ? CATEGORY_IN_USE
    : deleteFailed('Error deleting transaction category');
}

/**
 * Deletes a wallet with its own transactions, unless one of them is a side of
 * a transfer with another wallet: the other side would be deleted too. Returns
 * null on success, and also when the workspace has no such wallet.
 */
export async function deleteWalletWithoutTransfers({
  db,
  sbAdmin,
  walletId,
  wsId,
}: DeleteInput & { walletId: string }): Promise<FinanceDeleteFailure | null> {
  const transfersWithOtherWallets = () =>
    sbAdmin
      .from('workspace_wallet_transfers')
      .select(
        'from_side:wallet_transactions!workspace_wallet_transfers_from_transaction_id_fkey!inner(wallet_id), to_side:wallet_transactions!workspace_wallet_transfers_to_transaction_id_fkey!inner(wallet_id)'
      );

  try {
    const exists = await anyRow([
      sbAdmin
        .schema('private')
        .from('workspace_wallets')
        .select('id')
        .eq('id', walletId)
        .eq('ws_id', wsId)
        .limit(1),
    ]);
    if (!exists) return null;

    const hasTransfers = await anyRow([
      transfersWithOtherWallets()
        .eq('from_side.wallet_id', walletId)
        .neq('to_side.wallet_id', walletId)
        .limit(1),
      transfersWithOtherWallets()
        .eq('to_side.wallet_id', walletId)
        .neq('from_side.wallet_id', walletId)
        .limit(1),
    ]);
    if (hasTransfers) return WALLET_HAS_TRANSFERS;
  } catch (error) {
    console.error('Failed to check wallet transfers', error);
    return checkFailed('wallet');
  }

  const { error } = await db
    .schema('private')
    .from('workspace_wallets')
    .delete()
    .eq('id', walletId)
    .eq('ws_id', wsId);
  if (!error) return null;

  console.error('Failed to delete workspace wallet', error);
  return deleteFailed('Error deleting workspace wallets');
}
