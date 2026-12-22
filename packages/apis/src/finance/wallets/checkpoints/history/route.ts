import { NextResponse } from 'next/server';
import type { FinanceRouteAuthContext } from '../../../request-access';
import { getWalletRouteContext } from '../../wallet-access';
import {
  filterCheckpointIntervalsByWindow,
  filterCheckpointRowsByWindow,
  getOldestCheckpointWindowStart,
  listAccessibleCheckpointWallets,
  listLatestCheckpointRows,
  sanitizeAuditStatusesByWindow,
  sortNewestFirst,
} from '../access';
import {
  filterShownCheckpoints,
  filterShownIntervals,
  hideRevealingAuditStatuses,
  hideStoredLedgerBalance,
  listCheckpointVisibility,
} from '../confidential-balances';
import {
  getCheckpointLimit,
  getLedgerBalanceForCheckpointRead,
  isCheckpointStorageMissing,
  listCheckpointIntervals,
  listWalletAuditStatuses,
  normalizeCheckpoint,
  summarizeCheckpointTotals,
  WALLET_CHECKPOINT_SELECT,
} from '../helpers';
import type {
  WalletCheckpointHistoryInterval,
  WalletCheckpointRow,
} from '../types';

type Params = {
  params: Promise<{
    wsId: string;
  }>;
};

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { wsId } = await params;
  const access = await getWalletRouteContext(
    req,
    wsId,
    'view_transactions',
    authContext
  );

  if (access.response) {
    return access.response;
  }

  try {
    const limit = getCheckpointLimit(req);
    const { wallets, windowStartsByWalletId } =
      await listAccessibleCheckpointWallets(access.context);
    const walletIds = wallets.map((wallet) => wallet.id);

    if (walletIds.length === 0) {
      return NextResponse.json({
        audit_statuses: [],
        checkpoints: [],
        intervals: [],
        latest_checkpoints: [],
        totals_by_currency: [],
        wallets: [],
      });
    }

    let checkpointQuery = access.context.sbAdmin
      .schema('private')
      .from('workspace_wallet_checkpoints')
      .select(WALLET_CHECKPOINT_SELECT)
      .in('wallet_id', walletIds);

    const oldestWindowStart = getOldestCheckpointWindowStart(
      windowStartsByWalletId
    );
    if (oldestWindowStart) {
      checkpointQuery = checkpointQuery.gte('checked_at', oldestWindowStart);
    }

    const { data, error } = await checkpointQuery
      .order('checked_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit * walletIds.length);

    if (error) {
      if (isCheckpointStorageMissing(error)) {
        return NextResponse.json({
          audit_statuses: [],
          checkpoints: [],
          intervals: [],
          latest_checkpoints: [],
          totals_by_currency: [],
          wallets,
        });
      }

      return NextResponse.json(
        { message: 'Error fetching wallet checkpoints' },
        { status: 500 }
      );
    }

    const checkpointRows = filterCheckpointRowsByWindow(
      (data ?? []) as WalletCheckpointRow[],
      windowStartsByWalletId
    );
    // The list above shares one row limit, so a quiet wallet's latest checkpoint
    // can be missing from it. Read the latest ones on their own and add them.
    const latestRows = await listLatestCheckpointRows({
      sbAdmin: access.context.sbAdmin,
      walletIds,
      windowStartsByWalletId,
    });
    const visibility = await listCheckpointVisibility(
      access.context,
      latestRows.map((row) => row.wallet_id)
    );
    const listedIds = new Set(checkpointRows.map((row) => row.id));
    const checkpoints = await Promise.all(
      filterShownCheckpoints(
        sortNewestFirst([
          ...checkpointRows,
          ...latestRows.filter((row) => !listedIds.has(row.id)),
        ]),
        visibility
      ).map(async (row) =>
        hideStoredLedgerBalance(
          normalizeCheckpoint(
            row,
            await getLedgerBalanceForCheckpointRead({
              checkedAt: row.checked_at,
              fallbackLedgerBalance: row.ledger_balance,
              sbAdmin: access.context.sbAdmin,
              walletId: row.wallet_id,
            })
          ),
          visibility
        )
      )
    );

    const latestIds = new Set(latestRows.map((row) => row.id));
    const latestCheckpoints = checkpoints.filter((checkpoint) =>
      latestIds.has(checkpoint.id)
    );

    const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));
    const intervalGroups = await Promise.all(
      walletIds.map(async (walletId) => {
        const wallet = walletById.get(walletId);
        const intervals = filterShownIntervals(
          filterCheckpointIntervalsByWindow(
            await listCheckpointIntervals({
              limit,
              sbAdmin: access.context.sbAdmin,
              walletId,
            }),
            walletId,
            windowStartsByWalletId
          ),
          walletId,
          visibility
        );

        return intervals.map(
          (interval) =>
            ({
              ...interval,
              currency: wallet?.currency ?? 'USD',
              wallet_id: walletId,
              wallet_name: wallet?.name ?? null,
            }) satisfies WalletCheckpointHistoryInterval
        );
      })
    );

    const auditStatuses = await hideRevealingAuditStatuses(
      access.context,
      sanitizeAuditStatusesByWindow(
        await listWalletAuditStatuses({
          sbAdmin: access.context.sbAdmin,
          walletIds,
        }),
        windowStartsByWalletId
      )
    );

    return NextResponse.json({
      audit_statuses: auditStatuses,
      checkpoints,
      intervals: intervalGroups
        .flat()
        .sort((a, b) => b.end_checked_at.localeCompare(a.end_checked_at)),
      latest_checkpoints: latestCheckpoints,
      totals_by_currency: summarizeCheckpointTotals(latestCheckpoints),
      wallets,
    });
  } catch (error) {
    if (
      isCheckpointStorageMissing(error as { code?: string; message?: string })
    ) {
      return NextResponse.json({
        audit_statuses: [],
        checkpoints: [],
        intervals: [],
        latest_checkpoints: [],
        totals_by_currency: [],
        wallets: [],
      });
    }

    return NextResponse.json(
      { message: 'Error fetching wallet checkpoint history' },
      { status: 500 }
    );
  }
}
