import { NextResponse } from 'next/server';
import type { FinanceRouteAuthContext } from '../../request-access';
import { getAccessibleWallets, getWalletRouteContext } from '../wallet-access';
import {
  canAccessCheckpointAt,
  listAccessibleCheckpointWallets,
  listLatestCheckpointRows,
} from './access';
import {
  filterShownCheckpoints,
  hideStoredLedgerBalance,
  isBeforeHiddenAmount,
  listCheckpointVisibility,
} from './confidential-balances';
import {
  checkpointBeforeHiddenAmountResponse,
  checkpointDatabaseErrorResponse,
  checkpointOutsideWindowResponse,
  getLedgerBalanceForCheckpointRead,
  isCheckpointStorageMissing,
  normalizeCheckpoint,
  parseJsonBody,
  summarizeCheckpointTotals,
  validationErrorResponse,
} from './helpers';
import { walletCheckpointBatchCreateSchema } from './schema';
import type { WalletCheckpointRow } from './types';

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
    const { wallets, windowStartsByWalletId } =
      await listAccessibleCheckpointWallets(access.context);
    const walletIds = wallets.map((wallet) => wallet.id);

    if (walletIds.length === 0) {
      return NextResponse.json({
        latest_checkpoints: [],
        totals_by_currency: [],
        wallets: [],
      });
    }

    let latestRows: WalletCheckpointRow[];
    try {
      latestRows = await listLatestCheckpointRows({
        sbAdmin: access.context.sbAdmin,
        walletIds,
        windowStartsByWalletId,
      });
    } catch (error) {
      if (
        isCheckpointStorageMissing(error as { code?: string; message?: string })
      ) {
        return NextResponse.json({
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

    const visibility = await listCheckpointVisibility(
      access.context,
      latestRows.map((row) => row.wallet_id)
    );
    const latestCheckpoints = await Promise.all(
      filterShownCheckpoints(latestRows, visibility).map(async (row) =>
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

    return NextResponse.json({
      latest_checkpoints: latestCheckpoints,
      totals_by_currency: summarizeCheckpointTotals(latestCheckpoints),
      wallets,
    });
  } catch {
    return NextResponse.json(
      { message: 'Error fetching wallet checkpoint summary' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { wsId } = await params;
  const body = await parseJsonBody(req);

  if (body.response) {
    return body.response;
  }

  const payloadResult = walletCheckpointBatchCreateSchema.safeParse(body.data);
  if (!payloadResult.success) {
    return validationErrorResponse(payloadResult.error);
  }

  const payload = payloadResult.data;
  const walletIds = payload.entries.map((entry) => entry.wallet_id);
  const uniqueWalletIds = [...new Set(walletIds)];

  if (uniqueWalletIds.length !== walletIds.length) {
    return NextResponse.json(
      { message: 'Duplicate wallet checkpoint entries are not allowed' },
      { status: 400 }
    );
  }

  const access = await getAccessibleWallets({
    req,
    wsId,
    walletIds,
    requiredPermission: 'update_wallets',
    select: 'id,currency',
    authContext,
  });

  if (access.response) {
    return access.response;
  }

  if (access.wallets.length !== walletIds.length) {
    return NextResponse.json({ message: 'Wallet not found' }, { status: 404 });
  }

  const checkedAt = payload.checked_at ?? new Date().toISOString();

  try {
    if (payload.checked_at !== undefined) {
      const allowed = await Promise.all(
        walletIds.map((walletId) =>
          canAccessCheckpointAt(access.context, walletId, checkedAt)
        )
      );

      if (allowed.includes(false)) {
        return checkpointOutsideWindowResponse();
      }
    }

    const revealing = await Promise.all(
      walletIds.map((walletId) =>
        isBeforeHiddenAmount(access.context, walletId, checkedAt)
      )
    );

    if (revealing.includes(true)) {
      return checkpointBeforeHiddenAmountResponse();
    }
  } catch {
    return NextResponse.json(
      { message: 'Error saving wallet checkpoint' },
      { status: 500 }
    );
  }

  const { data, error } = await access.context.sbAdmin
    .schema('private')
    .rpc('create_workspace_wallet_checkpoints_batch', {
      _actor_id: access.context.userId,
      _checked_at: checkedAt,
      _entries: payload.entries,
      _ws_id: access.context.normalizedWsId,
    });

  if (error) {
    return checkpointDatabaseErrorResponse(error);
  }

  const checkpoints = ((data ?? []) as WalletCheckpointRow[]).map((row) =>
    normalizeCheckpoint(row, row.ledger_balance)
  );

  return NextResponse.json(
    {
      data: checkpoints,
      totals_by_currency: summarizeCheckpointTotals(checkpoints),
    },
    { status: 201 }
  );
}
