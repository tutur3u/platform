import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

// Use the same wallet windows, transaction directions and redaction as the
// ledger. Bind the subsequent read or write to the returned wallet as well.
export async function visibleReportWallet(
  client: TypedSupabaseClient,
  wsId: string,
  actorId: string,
  transactionId: string,
  permissions: Pick<PermissionsResult, 'withoutPermission'>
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
  if (!row || row.id !== transactionId || row.amount == null) return null;
  const { withoutPermission } = permissions;
  if (
    (row.is_amount_confidential &&
      withoutPermission('view_confidential_amount')) ||
    (row.is_description_confidential &&
      withoutPermission('view_confidential_description')) ||
    (row.is_category_confidential &&
      withoutPermission('view_confidential_category')) ||
    ((row.is_amount_confidential ||
      row.is_description_confidential ||
      row.is_category_confidential) &&
      withoutPermission('update_confidential_transactions'))
  )
    return null;
  return row.wallet_id;
}
