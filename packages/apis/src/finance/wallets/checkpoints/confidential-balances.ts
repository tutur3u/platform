import type {
  WalletCheckpoint,
  WalletCheckpointAuditStatus,
  WalletCheckpointInterval,
} from './types';

/**
 * Two ledger balances of a wallet tell the sum of the transactions between
 * them. With a hidden amount among those, the member could work it out. A
 * checkpoint gives such a balance, so a member without
 * `view_confidential_amount` gets only those with no hidden amount after them.
 */
type ConfidentialBalanceContext = {
  permissions:
    | {
        withoutPermission: (permission: 'view_confidential_amount') => boolean;
      }
    | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any;
};

type CheckpointTime = { checked_at: string; id: string };
type CheckpointVisibility = { id: string; isShown: boolean };

/**
 * Newest first, per wallet. Has no entry for a wallet without hidden amounts,
 * where every checkpoint is shown.
 */
export type CheckpointVisibilityByWallet = Map<string, CheckpointVisibility[]>;

// Below the 1000 rows PostgREST returns at most. Older ones are not shown.
const MAX_CHECKPOINTS = 500;

const walletKey = (walletId: string) => walletId.toLowerCase();

/** Postgres keeps microseconds, which Date drops. */
function toMicroseconds(timestamp: string) {
  const micros = /\.\d{3}(\d{1,3})/u.exec(timestamp)?.[1] ?? '';
  return Date.parse(timestamp) * 1000 + Number(micros.padEnd(3, '0'));
}

/**
 * Shows a checkpoint only when no hidden amount comes after it. Then none lies
 * between two shown balances, the current one included.
 */
export function resolveCheckpointVisibility({
  checkpoints,
  latestHiddenAmountTime,
}: {
  checkpoints: CheckpointTime[];
  latestHiddenAmountTime: string;
}): CheckpointVisibility[] {
  const hiddenTime = toMicroseconds(latestHiddenAmountTime);

  return checkpoints
    .map(({ checked_at, id }) => ({ id, time: toMicroseconds(checked_at) }))
    .sort((a, b) => b.time - a.time)
    .map(({ id, time }) => ({ id, isShown: time >= hiddenTime }));
}

/** Without known permissions, hidden amounts stay hidden. */
function seesHiddenAmounts({ permissions }: ConfidentialBalanceContext) {
  return permissions?.withoutPermission('view_confidential_amount') === false;
}

async function getLatestHiddenAmountTime(
  { sbAdmin }: ConfidentialBalanceContext,
  walletId: string
) {
  const { data, error } = await sbAdmin
    .from('wallet_transactions')
    .select('taken_at')
    .eq('wallet_id', walletId)
    .eq('is_amount_confidential', true)
    .order('taken_at', { ascending: false })
    .limit(1);

  if (error) {
    throw error;
  }

  return ((data ?? []) as Array<{ taken_at: string }>)[0]?.taken_at;
}

/** Decides from all checkpoints of a wallet, so every route agrees. */
export async function listCheckpointVisibility(
  context: ConfidentialBalanceContext,
  walletIds: string[]
): Promise<CheckpointVisibilityByWallet> {
  if (seesHiddenAmounts(context)) {
    return new Map();
  }

  const entries = await Promise.all(
    [...new Set(walletIds)].map(async (walletId) => {
      const latestHiddenAmountTime = await getLatestHiddenAmountTime(
        context,
        walletId
      );

      if (!latestHiddenAmountTime) {
        return null;
      }

      const { data, error } = await context.sbAdmin
        .schema('private')
        .from('workspace_wallet_checkpoints')
        .select('id, checked_at')
        .eq('wallet_id', walletId)
        .order('checked_at', { ascending: false })
        .limit(MAX_CHECKPOINTS);

      if (error) {
        throw error;
      }

      return [
        walletKey(walletId),
        resolveCheckpointVisibility({
          checkpoints: (data ?? []) as CheckpointTime[],
          latestHiddenAmountTime,
        }),
      ] as const;
    })
  );

  return new Map(entries.filter((entry) => entry !== null));
}

/**
 * Whether a member who may not see hidden amounts would get the ledger balance
 * from before one. Choosing the time freely, they could compare two of them.
 */
export async function isBeforeHiddenAmount(
  context: ConfidentialBalanceContext,
  walletId: string,
  checkedAt: string
) {
  if (seesHiddenAmounts(context)) {
    return false;
  }

  const latest = await getLatestHiddenAmountTime(context, walletId);
  return !!latest && toMicroseconds(latest) > toMicroseconds(checkedAt);
}

export function hasHiddenAmounts(
  visibility: CheckpointVisibilityByWallet,
  walletId: string
) {
  return visibility.has(walletKey(walletId));
}

/** A checkpoint that was not read is not shown. */
export function isCheckpointShown(
  visibility: CheckpointVisibilityByWallet,
  walletId: string,
  checkpointId: string
) {
  const checkpoints = visibility.get(walletKey(walletId));

  return (
    !checkpoints ||
    checkpoints.some(
      ({ id, isShown }) => isShown && id === checkpointId.toLowerCase()
    )
  );
}

export function filterShownCheckpoints<
  T extends { id: string; wallet_id: string },
>(rows: T[], visibility: CheckpointVisibilityByWallet) {
  return rows.filter((row) =>
    isCheckpointShown(visibility, row.wallet_id, row.id)
  );
}

export function filterShownIntervals<T extends WalletCheckpointInterval>(
  intervals: T[],
  walletId: string,
  visibility: CheckpointVisibilityByWallet
) {
  return intervals.filter(
    (interval) =>
      isCheckpointShown(visibility, walletId, interval.start_checkpoint_id) &&
      isCheckpointShown(visibility, walletId, interval.end_checkpoint_id)
  );
}

/** An interval also depends on the checkpoint before it. */
export function isReconciliationShown(
  visibility: CheckpointVisibilityByWallet,
  {
    basis,
    checkpointId,
    walletId,
  }: {
    basis: 'checkpoint' | 'interval';
    checkpointId: string;
    walletId: string;
  }
) {
  if (!isCheckpointShown(visibility, walletId, checkpointId)) {
    return false;
  }

  const checkpoints = visibility.get(walletKey(walletId));

  if (!checkpoints || basis === 'checkpoint') {
    return true;
  }

  const index = checkpoints.findIndex(
    ({ id }) => id === checkpointId.toLowerCase()
  );
  return checkpoints[index + 1]?.isShown === true;
}

/**
 * The stored ledger balance is from when the checkpoint was saved. Next to the
 * current one for the same time, it tells what was added or changed since.
 */
export function hideStoredLedgerBalance(
  checkpoint: WalletCheckpoint,
  visibility: CheckpointVisibilityByWallet
): WalletCheckpoint {
  if (!hasHiddenAmounts(visibility, checkpoint.wallet_id)) {
    return checkpoint;
  }

  return {
    ...checkpoint,
    ledger_balance: checkpoint.current_ledger_balance,
    original_variance: checkpoint.current_variance,
  };
}

/** Reports the wallet without its latest checkpoint: only the ledger. */
export function withoutLatestCheckpoint(
  status: WalletCheckpointAuditStatus
): WalletCheckpointAuditStatus {
  return {
    ...status,
    audited_balance: status.ledger_balance,
    checkpoint_ledger_balance: null,
    latest_actual_balance: null,
    latest_checked_at: null,
    latest_checkpoint_id: null,
    post_checkpoint_delta: 0,
    post_checkpoint_transaction_count: 0,
    status: 'no_checkpoint',
    variance: 0,
  };
}

export async function hideRevealingAuditStatuses(
  context: ConfidentialBalanceContext,
  statuses: WalletCheckpointAuditStatus[]
) {
  const visibility = await listCheckpointVisibility(
    context,
    statuses
      .filter((status) => status.latest_checkpoint_id)
      .map((status) => status.wallet_id)
  );

  return statuses.map((status) => {
    if (
      !status.latest_checkpoint_id ||
      !hasHiddenAmounts(visibility, status.wallet_id)
    ) {
      return status;
    }

    if (
      !isCheckpointShown(
        visibility,
        status.wallet_id,
        status.latest_checkpoint_id
      )
    ) {
      return withoutLatestCheckpoint(status);
    }

    return {
      ...status,
      checkpoint_ledger_balance:
        status.ledger_balance - status.post_checkpoint_delta,
    };
  });
}
