import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type TransactionDelete = {
  /** True when the person may delete confidential transactions. */
  allowConfidential: boolean;
  /** Every row that goes, with both sides of a transfer. */
  transactionIds: string[];
  /** The wallets the person's delete access was checked for. */
  walletIds: string[];
  wsId: string;
};

type DeleteError = { code?: string; details?: string | null; message: string };

export type TransactionDeleteResult =
  | { status: 'deleted' }
  /** A row, link or wallet changed after the caller's checks. */
  | { status: 'changed' }
  | { error: DeleteError; status: 'failed' };

type DeleteClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'delete_wallet_transactions_checked',
      args: {
        p_allow_confidential: boolean;
        p_transaction_ids: string[];
        p_wallet_ids: string[];
        p_ws_id: string;
      }
    ): PromiseLike<{ error: DeleteError | null }>;
  };
};

export const TRANSACTIONS_CHANGED_MESSAGE =
  'This transaction has changed. Reload and try again.';

/**
 * Deletes the rows in one step that repeats the caller's checks while it holds
 * them. Returns null while the database does not have the function yet.
 */
export async function deleteCheckedTransactions(
  sbAdmin: TypedSupabaseClient,
  input: TransactionDelete
): Promise<TransactionDeleteResult | null> {
  const { error } = await (sbAdmin as unknown as DeleteClient)
    .schema('private')
    .rpc('delete_wallet_transactions_checked', {
      p_allow_confidential: input.allowConfidential,
      p_transaction_ids: input.transactionIds,
      p_wallet_ids: [...new Set(input.walletIds)],
      p_ws_id: input.wsId,
    });
  if (!error) return { status: 'deleted' };
  if (error.code === 'PGRST202') return null;
  if (error.message === 'TRANSACTIONS_CHANGED') return { status: 'changed' };
  return { error, status: 'failed' };
}

/** Deletes the rows: every one of them or none. */
export async function deleteTransactions(
  sbAdmin: TypedSupabaseClient,
  input: TransactionDelete
): Promise<TransactionDeleteResult> {
  const checked = await deleteCheckedTransactions(sbAdmin, input);
  if (checked) return checked;

  const { error } = await sbAdmin
    .from('wallet_transactions')
    .delete()
    .in('id', input.transactionIds);
  return error ? { error, status: 'failed' } : { status: 'deleted' };
}
