import {
  type HiddenBalanceContext,
  isBalanceHidden,
  seesHiddenAmounts,
} from '@tuturuuu/utils/finance/hidden-balances';
import type { WalletCheckpoint, WalletCheckpointHiddenBalance } from './types';

/** Postgres keeps microseconds, which Date drops. */
function toMicroseconds(timestamp: string) {
  const micros = /\.\d{3}(\d{1,3})/u.exec(timestamp)?.[1] ?? '';
  return Date.parse(timestamp) * 1000 + Number(micros.padEnd(3, '0'));
}

/**
 * Whether a member who may not see hidden amounts would save a checkpoint from
 * before one.
 */
export async function isBeforeHiddenAmount(
  context: HiddenBalanceContext,
  walletId: string,
  checkedAt: string
) {
  if (seesHiddenAmounts(context)) {
    return false;
  }

  const { data, error } = await context.sbAdmin
    .from('wallet_transactions')
    .select('taken_at')
    .eq('wallet_id', walletId)
    .eq('is_amount_confidential', true)
    .order('taken_at', { ascending: false })
    .limit(1);

  if (error) {
    throw error;
  }

  const latest = ((data ?? []) as Array<{ taken_at: string }>)[0]?.taken_at;
  return !!latest && toMicroseconds(latest) > toMicroseconds(checkedAt);
}

/**
 * A checkpoint holds the balance of its time, so a wallet with a hidden balance
 * has none to show.
 */
export function withoutHiddenWallets<T extends { wallet_id: string }>(
  rows: T[],
  hidden: Set<string>
) {
  return rows.filter((row) => !isBalanceHidden(hidden, row.wallet_id));
}

/**
 * The answer to saving a checkpoint: what the member sent, without what the
 * ledger says about it.
 */
export function hideCheckpointLedger(
  checkpoint: WalletCheckpoint,
  hidden: Set<string>
): WalletCheckpoint | WalletCheckpointHiddenBalance {
  if (!isBalanceHidden(hidden, checkpoint.wallet_id)) {
    return checkpoint;
  }

  return {
    ...checkpoint,
    current_ledger_balance: null,
    current_variance: null,
    is_balance_hidden: true,
    ledger_balance: null,
    original_variance: null,
  };
}
