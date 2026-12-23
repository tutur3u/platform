import {
  hasTransferChain,
  linkedTransactionIds,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import { NextResponse } from 'next/server';
import type { FinanceRouteContext } from '../request-access';
import { validateFinanceWalletWriteAccess } from '../workspace-references';

export type LinkedTransactionContext = Pick<
  FinanceRouteContext,
  'normalizedWsId' | 'sbAdmin'
> & {
  permissions: Pick<FinanceRouteContext['permissions'], 'withoutPermission'>;
  user: Pick<FinanceRouteContext['user'], 'id'>;
};

/** Changing one row of a chain also changes rows the caller did not name. */
export const TRANSFER_CHAIN_MESSAGES = {
  delete:
    'This transfer is linked to another transfer, so it cannot be deleted',
  update:
    'This transfer is linked to another transfer, so it cannot be changed',
} as const;

const message = (text: string, status: number) =>
  NextResponse.json({ message: text }, { status });

/**
 * A transfer is one record shown in two wallets: the database passes an edit or
 * a delete of one side on to the other. Checks the sides the caller did not
 * name, and returns the response to send when the caller may not change them.
 * Ordinary transactions pass. The caller checks the named transactions itself.
 */
export async function validateLinkedTransactionAccess(
  context: LinkedTransactionContext,
  transactionIds: string[],
  action: 'update' | 'delete'
): Promise<NextResponse | null> {
  const { normalizedWsId, permissions, sbAdmin } = context;
  const links = await loadTransferLinks(sbAdmin, transactionIds);
  if (!links) return message('Error checking transfer link', 500);
  if (hasTransferChain(links))
    return message(TRANSFER_CHAIN_MESSAGES[action], 409);

  const linkedIds = linkedTransactionIds(links, transactionIds);
  if (linkedIds.length === 0) return null;

  const { data: rows, error: rowsError } = await sbAdmin
    .from('wallet_transactions')
    .select(
      'id, wallet_id, is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .in('id', linkedIds);
  if (rowsError || rows?.length !== linkedIds.length)
    return message('Error checking transfer link', 500);

  const walletIds = [...new Set(rows.map((row) => row.wallet_id))];
  const { data: wallets, error: walletsError } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('ws_id', normalizedWsId)
    .in('id', walletIds);
  if (walletsError) return message('Error checking transfer link', 500);
  if (
    wallets?.length !== walletIds.length ||
    (await validateFinanceWalletWriteAccess(
      context,
      walletIds,
      `${action}_transactions`
    ))
  )
    return message(
      action === 'delete'
        ? 'You need access to both wallets to delete this transfer'
        : 'You need access to both wallets to change this transfer',
      403
    );

  const isConfidential = rows.some(
    (row) =>
      row.is_amount_confidential ||
      row.is_description_confidential ||
      row.is_category_confidential
  );
  if (
    isConfidential &&
    permissions.withoutPermission(`${action}_confidential_transactions`)
  )
    return message(
      `Insufficient permissions to ${action} confidential transactions`,
      403
    );

  return null;
}
