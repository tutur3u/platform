import { hideWalletBalances } from '@tuturuuu/utils/finance/hidden-balances';
import {
  type CheckpointWalletContext,
  sanitizeAuditStatusesByWindow,
} from './checkpoints/access';
import { listWalletAuditStatuses } from './checkpoints/helpers';

/**
 * Prepares wallets for a response: attaches the latest checkpoint to each and
 * takes out the balances the member may not see.
 *
 * A member without `manage_finance` must pass a window start for every wallet:
 * a checkpoint older than it is reported as `no_checkpoint` with the ledger
 * balance, the same as in the checkpoint history. Pass an empty map only for
 * full access. A wallet with a hidden balance gets no checkpoint data at all.
 *
 * With an error there is no data, because the balances were not checked.
 */
export async function attachWalletAuditData<T extends Record<string, unknown>>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any,
  wallets: T[],
  windowStartsByWalletId: Map<string, string>,
  permissions: CheckpointWalletContext['permissions']
): Promise<{ data: Array<Record<string, unknown>>; error: unknown | null }> {
  try {
    const shown: Array<Record<string, unknown>> = await hideWalletBalances(
      { permissions, sbAdmin },
      wallets
    );
    const walletIds = [
      ...new Set(
        shown
          .filter((wallet) => !wallet.is_balance_hidden)
          .map((wallet) => wallet.id)
          .filter((id): id is string => typeof id === 'string')
      ),
    ];
    const statuses = sanitizeAuditStatusesByWindow(
      await listWalletAuditStatuses({ sbAdmin, walletIds }),
      windowStartsByWalletId
    );
    const statusByWalletId = new Map(
      statuses
        .filter((status) => walletIds.includes(status.wallet_id))
        .map((status) => [status.wallet_id, status])
    );

    return {
      data: shown.map((wallet) => {
        const status = statusByWalletId.get(String(wallet.id));
        if (!status) {
          return wallet;
        }

        return {
          ...wallet,
          audit_actual_balance: status.latest_actual_balance,
          audit_balance: status.audited_balance,
          audit_checkpoint_id: status.latest_checkpoint_id,
          audit_checked_at: status.latest_checked_at,
          audit_ledger_balance: status.ledger_balance,
          audit_post_checkpoint_delta: status.post_checkpoint_delta,
          audit_post_checkpoint_transaction_count:
            status.post_checkpoint_transaction_count,
          audit_status: status.status,
          audit_variance: status.variance,
        };
      }),
      error: null,
    };
  } catch (error) {
    return { data: [], error };
  }
}
