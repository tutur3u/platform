import { hideWalletBalances } from '@tuturuuu/utils/finance/hidden-balances';
import { normalizeSummaryWallet, WALLET_CHECKPOINT_SELECT } from './helpers';
import type {
  WalletCheckpointAuditStatus,
  WalletCheckpointInterval,
  WalletCheckpointRow,
  WalletCheckpointSummaryWallet,
} from './types';

export type CheckpointWalletContext = {
  normalizedWsId: string;
  permissions?: {
    withoutPermission: (
      permission: 'manage_finance' | 'view_confidential_amount'
    ) => boolean;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any;
  userId: string;
};

type WalletWhitelistWindowRow = {
  custom_days: number | null;
  viewing_window: string | null;
  wallet_id: string;
};

export type CheckpointWalletAccess = {
  wallets: WalletCheckpointSummaryWallet[];
  windowStartsByWalletId: Map<string, string>;
};

const VIEWING_WINDOW_DAYS: Record<string, number> = {
  '1_day': 1,
  '3_days': 3,
  '7_days': 7,
  '2_weeks': 14,
  '1_month': 30,
  '1_quarter': 90,
  '1_year': 365,
};

export function getWalletViewingWindowDays(
  viewingWindow: string | null | undefined,
  customDays: number | null | undefined
) {
  if (viewingWindow === 'custom') {
    return typeof customDays === 'number' && customDays >= 1 ? customDays : 30;
  }

  return viewingWindow ? (VIEWING_WINDOW_DAYS[viewingWindow] ?? 30) : 30;
}

export function getCheckpointWindowStart({
  customDays,
  now = new Date(),
  viewingWindow,
}: {
  customDays: number | null | undefined;
  now?: Date;
  viewingWindow: string | null | undefined;
}) {
  const windowDays = getWalletViewingWindowDays(viewingWindow, customDays);
  return new Date(
    now.getTime() - windowDays * 24 * 60 * 60 * 1000
  ).toISOString();
}

export function buildCheckpointWindowStarts(
  rows: WalletWhitelistWindowRow[],
  now = new Date()
) {
  const widestWindowByWalletId = new Map<
    string,
    { customDays: number | null; days: number; viewingWindow: string | null }
  >();

  for (const row of rows) {
    const days = getWalletViewingWindowDays(
      row.viewing_window,
      row.custom_days
    );
    const existing = widestWindowByWalletId.get(row.wallet_id);

    if (!existing || days > existing.days) {
      widestWindowByWalletId.set(row.wallet_id, {
        customDays: row.custom_days,
        days,
        viewingWindow: row.viewing_window,
      });
    }
  }

  return new Map(
    [...widestWindowByWalletId.entries()].map(([walletId, window]) => [
      walletId,
      getCheckpointWindowStart({
        customDays: window.customDays,
        now,
        viewingWindow: window.viewingWindow,
      }),
    ])
  );
}

export function getOldestCheckpointWindowStart(
  windowStartsByWalletId: Map<string, string>
) {
  let oldestStart: string | undefined;
  let oldestTime = Number.POSITIVE_INFINITY;

  for (const windowStart of windowStartsByWalletId.values()) {
    const windowTime = Date.parse(windowStart);

    if (Number.isFinite(windowTime) && windowTime < oldestTime) {
      oldestTime = windowTime;
      oldestStart = windowStart;
    }
  }

  return oldestStart;
}

function isAtOrAfterWindowStart(checkedAt: string, windowStart: string) {
  const checkedAtTime = Date.parse(checkedAt);
  const windowStartTime = Date.parse(windowStart);

  return (
    Number.isFinite(checkedAtTime) &&
    Number.isFinite(windowStartTime) &&
    checkedAtTime >= windowStartTime
  );
}

export function isCheckpointVisibleForWallet({
  checkedAt,
  walletId,
  windowStartsByWalletId,
}: {
  checkedAt: string;
  walletId: string;
  windowStartsByWalletId: Map<string, string>;
}) {
  const windowStart = windowStartsByWalletId.get(walletId);

  if (!windowStart) {
    return true;
  }

  return isAtOrAfterWindowStart(checkedAt, windowStart);
}

export function filterCheckpointRowsByWindow<T extends WalletCheckpointRow>(
  rows: T[],
  windowStartsByWalletId: Map<string, string>
) {
  if (windowStartsByWalletId.size === 0) {
    return rows;
  }

  return rows.filter((row) =>
    isCheckpointVisibleForWallet({
      checkedAt: row.checked_at,
      walletId: row.wallet_id,
      windowStartsByWalletId,
    })
  );
}

export function filterCheckpointIntervalsByWindow<
  T extends WalletCheckpointInterval,
>(
  intervals: T[],
  walletId: string,
  windowStartsByWalletId: Map<string, string>
) {
  const windowStart = windowStartsByWalletId.get(walletId);

  if (!windowStart) {
    return intervals;
  }

  return intervals.filter(
    (interval) =>
      isAtOrAfterWindowStart(interval.start_checked_at, windowStart) &&
      isAtOrAfterWindowStart(interval.end_checked_at, windowStart)
  );
}

/** Reports the wallet without its latest checkpoint: only the ledger. */
function withoutLatestCheckpoint(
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

export function sanitizeAuditStatusesByWindow(
  auditStatuses: WalletCheckpointAuditStatus[],
  windowStartsByWalletId: Map<string, string>
) {
  if (windowStartsByWalletId.size === 0) {
    return auditStatuses;
  }

  return auditStatuses.map((status) => {
    if (
      !status.latest_checked_at ||
      isCheckpointVisibleForWallet({
        checkedAt: status.latest_checked_at,
        walletId: status.wallet_id,
        windowStartsByWalletId,
      })
    ) {
      return status;
    }

    return withoutLatestCheckpoint(status);
  });
}

/** Without known permissions, the member's roles and windows apply. */
function managesFinance({ permissions }: CheckpointWalletContext) {
  return permissions?.withoutPermission('manage_finance') === false;
}

export async function listAccessibleCheckpointWallets(
  context: CheckpointWalletContext
): Promise<CheckpointWalletAccess> {
  const hasManageFinance = managesFinance(context);

  let walletIds: string[] | undefined;
  let windowStartsByWalletId = new Map<string, string>();

  if (!hasManageFinance) {
    const { data: memberships, error: membershipsError } = await context.sbAdmin
      .from('workspace_role_members')
      .select('role_id, workspace_roles!inner(ws_id)')
      .eq('user_id', context.userId)
      .eq('workspace_roles.ws_id', context.normalizedWsId);

    if (membershipsError) {
      throw membershipsError;
    }

    const roleIds = ((memberships ?? []) as Array<{ role_id: string }>).map(
      (membership) => membership.role_id
    );

    if (roleIds.length === 0) {
      return { wallets: [], windowStartsByWalletId };
    }

    const { data: whitelistRows, error: whitelistError } = await context.sbAdmin
      .from('workspace_role_wallet_whitelist')
      .select('wallet_id, viewing_window, custom_days')
      .in('role_id', roleIds);

    if (whitelistError) {
      throw whitelistError;
    }

    windowStartsByWalletId = buildCheckpointWindowStarts(
      (whitelistRows ?? []) as WalletWhitelistWindowRow[]
    );
    walletIds = [
      ...new Set(
        ((whitelistRows ?? []) as WalletWhitelistWindowRow[]).map(
          (row) => row.wallet_id
        )
      ),
    ];

    if (walletIds.length === 0) {
      return { wallets: [], windowStartsByWalletId };
    }
  }

  let query = context.sbAdmin
    .schema('private')
    .from('workspace_wallets')
    // Every column, so archived_at reaches clients once the column exists.
    .select('*')
    .eq('ws_id', context.normalizedWsId);

  if (walletIds) {
    query = query.in('id', walletIds);
  }

  const { data, error } = await query.order('name', { ascending: true });

  if (error) {
    throw error;
  }

  const shown = await hideWalletBalances(
    { permissions: context.permissions, sbAdmin: context.sbAdmin },
    (data ?? []) as Array<Record<string, unknown>>
  );

  return {
    wallets: shown.map(normalizeSummaryWallet),
    windowStartsByWalletId,
  };
}

export async function getAccessibleCheckpointWindowStart(
  context: CheckpointWalletContext,
  walletId: string
) {
  const hasManageFinance = managesFinance(context);

  if (hasManageFinance) {
    return undefined;
  }

  const { data: memberships, error: membershipsError } = await context.sbAdmin
    .from('workspace_role_members')
    .select('role_id, workspace_roles!inner(ws_id)')
    .eq('user_id', context.userId)
    .eq('workspace_roles.ws_id', context.normalizedWsId);

  if (membershipsError) {
    throw membershipsError;
  }

  const roleIds = ((memberships ?? []) as Array<{ role_id: string }>).map(
    (membership) => membership.role_id
  );

  if (roleIds.length === 0) {
    return getCheckpointWindowStart({
      customDays: null,
      viewingWindow: null,
    });
  }

  const { data: whitelistRows, error: whitelistError } = await context.sbAdmin
    .from('workspace_role_wallet_whitelist')
    .select('wallet_id, viewing_window, custom_days')
    .eq('wallet_id', walletId)
    .in('role_id', roleIds);

  if (whitelistError) {
    throw whitelistError;
  }

  // The rows are all for this wallet. Do not look the ID up again: the caller's
  // spelling (such as uppercase) can differ from the stored one.
  const [windowStart] = buildCheckpointWindowStarts(
    (whitelistRows ?? []) as WalletWhitelistWindowRow[]
  ).values();

  return (
    windowStart ??
    getCheckpointWindowStart({
      customDays: null,
      viewingWindow: null,
    })
  );
}

/** No window start means the member sees every checkpoint. */
export function isInsideCheckpointWindow(
  checkedAt: string,
  windowStart: string | undefined
) {
  return !windowStart || isAtOrAfterWindowStart(checkedAt, windowStart);
}

/**
 * Limits a checkpoint query to the rows the member may see. On an update or
 * delete the window is then part of the write itself, and a hidden checkpoint
 * matches nothing, the same as one that does not exist.
 */
export function limitToCheckpointWindow<
  T extends { gte: (column: string, value: string) => T },
>(query: T, windowStart: string | undefined): T {
  return windowStart ? query.gte('checked_at', windowStart) : query;
}

/**
 * Each wallet's latest checkpoint inside its viewing window, newest first.
 * Every wallet has its own query. One query for all of them shares a single
 * row limit, and a busy wallet can fill it and hide a quiet one.
 */
export async function listLatestCheckpointRows({
  sbAdmin,
  walletIds,
  windowStartsByWalletId,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any;
  walletIds: string[];
  windowStartsByWalletId: Map<string, string>;
}): Promise<WalletCheckpointRow[]> {
  const rows = await Promise.all(
    walletIds.map(async (walletId) => {
      const { data, error } = await limitToCheckpointWindow(
        sbAdmin
          .schema('private')
          .from('workspace_wallet_checkpoints')
          .select(WALLET_CHECKPOINT_SELECT)
          .eq('wallet_id', walletId),
        windowStartsByWalletId.get(walletId)
      )
        .order('checked_at', { ascending: false })
        .limit(1);

      if (error) {
        throw error;
      }

      return (data ?? []) as WalletCheckpointRow[];
    })
  );

  return sortNewestFirst(rows.flat());
}

export function sortNewestFirst<T extends { checked_at: string }>(rows: T[]) {
  return rows.sort(
    (a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at)
  );
}

/** Whether the member may see checkpoint data for this wallet at this time. */
export async function canAccessCheckpointAt(
  context: CheckpointWalletContext,
  walletId: string,
  checkedAt: string
) {
  const windowStart = await getAccessibleCheckpointWindowStart(
    context,
    walletId
  );

  return isInsideCheckpointWindow(checkedAt, windowStart);
}

/**
 * Whether the member may see a reconciliation of this checkpoint. An interval
 * also depends on the previous checkpoint, so both must be in the window.
 */
export async function canAccessCheckpointReconciliation(
  context: CheckpointWalletContext,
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
  const windowStart = await getAccessibleCheckpointWindowStart(
    context,
    walletId
  );

  if (!windowStart) {
    return true;
  }

  const checkpointTimes = () =>
    context.sbAdmin
      .schema('private')
      .from('workspace_wallet_checkpoints')
      .select('checked_at')
      .eq('wallet_id', walletId);

  const { data: checkpoint, error } = await checkpointTimes()
    .eq('id', checkpointId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (
    !checkpoint ||
    !isAtOrAfterWindowStart(checkpoint.checked_at, windowStart)
  ) {
    return false;
  }

  if (basis === 'checkpoint') {
    return true;
  }

  const { data: previous, error: previousError } = await checkpointTimes()
    .lt('checked_at', checkpoint.checked_at)
    .order('checked_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (previousError) {
    throw previousError;
  }

  return !!previous && isAtOrAfterWindowStart(previous.checked_at, windowStart);
}
