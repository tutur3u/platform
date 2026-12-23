import { NextResponse } from 'next/server';
import type { FinanceRouteContext } from '../request-access';
import { validateFinanceWalletWriteAccess } from '../workspace-references';

/**
 * Loads the wallets a transfer moves between. `previousWalletIds` are the
 * wallets its stored rows sit in: they must belong to the same workspace, or a
 * finance manager could pull another workspace's rows into their own wallets.
 */
export async function loadTransferWallets(
  context: FinanceRouteContext,
  data: { origin_wallet_id: string; destination_wallet_id: string },
  permission: 'create_transactions' | 'update_transactions',
  previousWalletIds: string[] = [],
  defaultWalletId?: string | null
) {
  const ids = [data.origin_wallet_id, data.destination_wallet_id];
  const response = await validateFinanceWalletWriteAccess(
    context,
    [...ids, ...previousWalletIds],
    permission,
    { defaultWalletId }
  );
  if (response) return { response };
  const allIds = [...new Set([...ids, ...previousWalletIds])];
  const { data: wallets, error } = await context.sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id, currency')
    .eq('ws_id', context.normalizedWsId)
    .in('id', allIds);
  const originWallet = wallets?.find(
    (wallet: { id: string; currency: string }) =>
      wallet.id === data.origin_wallet_id
  );
  const destWallet = wallets?.find(
    (wallet: { id: string; currency: string }) =>
      wallet.id === data.destination_wallet_id
  );
  if (error || !originWallet?.currency || !destWallet?.currency) {
    return {
      response: NextResponse.json(
        { message: 'Invalid wallets' },
        { status: 400 }
      ),
    };
  }
  const found = new Set(wallets?.map((wallet: { id: string }) => wallet.id));
  if (!previousWalletIds.every((id) => found.has(id))) {
    return {
      response: NextResponse.json(
        { message: 'Transfer transactions not found' },
        { status: 404 }
      ),
    };
  }
  return { originWallet, destWallet };
}
