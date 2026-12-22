import {
  type CheckpointWalletContext,
  sanitizeAuditStatusesByWindow,
} from './checkpoints/access';
import { hideRevealingAuditStatuses } from './checkpoints/confidential-balances';
import { listWalletAuditStatuses } from './checkpoints/helpers';

/**
 * Attaches the latest checkpoint to each wallet. A member without
 * `manage_finance` must pass a window start for every wallet: a checkpoint
 * older than it is reported as `no_checkpoint` with the ledger balance, the
 * same as in the checkpoint history. Pass an empty map only for full access.
 * The same applies to a checkpoint that would reveal a hidden amount.
 */
export async function attachWalletAuditData<T extends Record<string, unknown>>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any,
  wallets: T[],
  windowStartsByWalletId: Map<string, string>,
  permissions: CheckpointWalletContext['permissions']
): Promise<{ data: T[]; error: unknown | null }> {
  const walletIds = [
    ...new Set(
      wallets
        .map((wallet) => wallet.id)
        .filter((id): id is string => typeof id === 'string')
    ),
  ];

  if (walletIds.length === 0) {
    return { data: wallets, error: null };
  }

  try {
    const statuses = await hideRevealingAuditStatuses(
      { permissions, sbAdmin },
      sanitizeAuditStatusesByWindow(
        await listWalletAuditStatuses({ sbAdmin, walletIds }),
        windowStartsByWalletId
      )
    );
    const statusByWalletId = new Map(
      statuses.map((status) => [status.wallet_id, status])
    );

    return {
      data: wallets.map((wallet) => {
        if (typeof wallet.id !== 'string') {
          return wallet;
        }

        const status = statusByWalletId.get(wallet.id);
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
    return { data: wallets, error };
  }
}
