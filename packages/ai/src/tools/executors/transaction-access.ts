import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  hasTransferChain,
  linkedTransactionIds,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import type { MiraToolContext } from '../mira-tools';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';

export type TransactionChange =
  | { error: string }
  | {
      /** True when the change covers a confidential row and is allowed to. */
      allowConfidential: boolean;
      sbAdmin: TypedSupabaseClient;
      /** The transaction, and the other side when it is a transfer. */
      transactionIds: string[];
      /** The wallet that holds the named transaction. */
      walletId: string;
      walletIds: string[];
    };

/**
 * Checks whether the assistant may change a transaction, and returns the rows
 * the change covers. The tools already require `manage_finance`, which covers
 * every wallet of the workspace. A transfer changes in both wallets at once, so
 * both sides have to be in this workspace, and a confidential side needs its
 * own permission.
 */
export async function checkTransactionChange(
  ctx: MiraToolContext,
  transactionId: string,
  action: 'update' | 'delete'
): Promise<TransactionChange> {
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  // Loaded on use, so importing this module does not pull in server-only code.
  const { resolveToolAdminClient } =
    await import('./helpers/tool-admin-client');
  const sbAdmin = await resolveToolAdminClient(ctx);
  const links = await loadTransferLinks(sbAdmin, [transactionId]);
  if (!links) return { error: 'Could not check whether this is a transfer' };
  if (hasTransferChain(links))
    return {
      error: `This transfer is linked to another transfer, so it cannot be ${action === 'delete' ? 'deleted' : 'changed'}`,
    };

  const transactionIds = [
    transactionId,
    ...linkedTransactionIds(links, [transactionId]),
  ];
  const { data: rows, error } = await sbAdmin
    .from('wallet_transactions')
    .select(
      'id, wallet_id, is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .in('id', transactionIds);
  if (error) return { error: error.message };
  if (rows?.length !== transactionIds.length)
    return { error: 'Transaction not found in current workspace' };

  const walletIds = [...new Set(rows.map((row) => row.wallet_id))];
  const { data: wallets, error: walletsError } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('ws_id', wsId)
    .in('id', walletIds);
  if (walletsError) return { error: walletsError.message };
  if (wallets?.length !== walletIds.length)
    return { error: 'Transaction not found in current workspace' };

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
    return {
      error: `Insufficient permissions to ${action} confidential transactions`,
    };

  return {
    allowConfidential: isConfidential,
    sbAdmin,
    transactionIds,
    walletId: rows.find((row) => row.id === transactionId)?.wallet_id ?? '',
    walletIds,
  };
}
