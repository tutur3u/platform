import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { hasDebtPayments } from '@tuturuuu/utils/finance/safe-delete';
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
      transactionIds: string[];
      /** The wallet that holds the named transaction. */
      walletId: string;
      walletIds: string[];
    };

const NOT_CHECKED = {
  error:
    'Could not check for payments of a debt or loan, so nothing was changed. Try again later.',
};

/**
 * Checks whether the assistant may change a transaction, and returns the rows
 * the change covers. The tools already require `manage_finance`, which covers
 * every wallet of the workspace. A transfer, and the payment of a debt or loan,
 * belong to another record too, so people change those in Finance.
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

  const payments = await sbAdmin
    .schema('private')
    .from('workspace_debt_loan_transactions')
    .select('id')
    .in('transaction_id', transactionIds)
    .limit(1);
  if (payments.error || !payments.data) return NOT_CHECKED;
  if (transactionIds.length > 1 || payments.data.length > 0)
    return {
      error: `This is a transfer, or the payment of a debt or loan, so nothing was ${action}d. Ask the person to ${action} it in Finance.`,
    };

  return {
    allowConfidential: isConfidential,
    sbAdmin,
    transactionIds,
    walletId: rows.find((row) => row.id === transactionId)?.wallet_id ?? '',
    walletIds,
  };
}

/**
 * Checks whether the assistant may switch a category between income and
 * expense. The switch turns the amounts of its transactions, so people do it in
 * Finance when one of them pays a debt or loan.
 */
export async function checkCategorySwitch(
  ctx: MiraToolContext,
  categoryId: string,
  isExpense: boolean | null
): Promise<{ error: string } | null> {
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  const { resolveToolAdminClient } =
    await import('./helpers/tool-admin-client');
  const sbAdmin = await resolveToolAdminClient(ctx);
  const { data: category, error } = await sbAdmin
    .from('transaction_categories')
    .select('is_expense')
    .eq('id', categoryId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) return NOT_CHECKED;
  if (!category || category.is_expense === isExpense) return null;

  try {
    if (!(await hasDebtPayments(sbAdmin, wsId, 'category_id', categoryId)))
      return null;
  } catch (error) {
    console.error('Failed to check the payments of a category', error);
    return NOT_CHECKED;
  }
  return {
    error:
      'A transaction in this category pays a debt or loan, so nothing was updated. Ask the person to switch the category between income and expense in Finance.',
  };
}
