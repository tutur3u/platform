import {
  hasTransferChain,
  linkedTransactionIds,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import type { MiraToolContext } from '../mira-tools';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';

/**
 * Why the assistant may not change a transaction, or null when it may. The
 * tools already require `manage_finance`, which covers every wallet of the
 * workspace. A transfer changes in both wallets at once, so both sides have to
 * be in this workspace, and a confidential side needs its own permission.
 */
export async function getTransactionChangeError(
  ctx: MiraToolContext,
  transactionId: string,
  action: 'update' | 'delete'
): Promise<string | null> {
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  const links = await loadTransferLinks(ctx.supabase, [transactionId]);
  if (!links) return 'Could not check whether this is a transfer';
  if (hasTransferChain(links))
    return `This transfer is linked to another transfer, so it cannot be ${action === 'delete' ? 'deleted' : 'changed'}`;

  const transactionIds = [
    transactionId,
    ...linkedTransactionIds(links, [transactionId]),
  ];
  const { data: rows, error } = await ctx.supabase
    .from('wallet_transactions')
    .select(
      'id, wallet_id, is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .in('id', transactionIds);
  if (error) return error.message;
  if (rows?.length !== transactionIds.length)
    return 'Transaction not found in current workspace';

  const walletIds = [...new Set(rows.map((row) => row.wallet_id))];
  const { data: wallets, error: walletsError } = await ctx.supabase
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('ws_id', wsId)
    .in('id', walletIds);
  if (walletsError) return walletsError.message;
  if (wallets?.length !== walletIds.length)
    return 'Transaction not found in current workspace';

  const isConfidential = rows.some(
    (row) =>
      row.is_amount_confidential ||
      row.is_description_confidential ||
      row.is_category_confidential
  );
  if (
    isConfidential &&
    !(await ctx.authorizeWorkspaceTools?.(wsId, [
      `${action}_confidential_transactions`,
    ]))
  )
    return `Insufficient permissions to ${action} confidential transactions`;

  return null;
}
