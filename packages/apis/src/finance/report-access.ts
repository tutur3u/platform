import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

// Use the same wallet windows, transaction directions and redaction as the
// ledger. Bind the subsequent read or write to the returned wallet as well.
export async function visibleReportWallet(
  client: TypedSupabaseClient,
  wsId: string,
  actorId: string,
  transactionId: string
) {
  const { data, error } = await client.rpc(
    'get_wallet_transactions_with_permissions',
    {
      p_ws_id: wsId,
      p_user_id: actorId,
      p_transaction_ids: [transactionId],
      p_limit: 1,
    }
  );
  if (error) return null;
  const row = data?.[0];
  return row?.id === transactionId && row.amount != null ? row.wallet_id : null;
}
