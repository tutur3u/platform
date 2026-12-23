import {
  isBalanceHidden,
  listHiddenBalanceWallets,
} from '@tuturuuu/utils/finance/hidden-balances';
import { NextResponse } from 'next/server';
import type { FinanceRouteAuthContext } from '../../../request-access';
import {
  canAccessCheckpointAt,
  filterCheckpointIntervalsByWindow,
  filterCheckpointRowsByWindow,
  getAccessibleCheckpointWindowStart,
} from '../../checkpoints/access';
import {
  hideCheckpointLedger,
  isBeforeHiddenAmount,
} from '../../checkpoints/confidential-balances';
import {
  checkpointBeforeHiddenAmountResponse,
  checkpointDatabaseErrorResponse,
  checkpointOutsideWindowResponse,
  getCheckpointLimit,
  getLedgerBalanceAt,
  getLedgerBalanceForCheckpointRead,
  isCheckpointStorageMissing,
  listCheckpointIntervals,
  normalizeCheckpoint,
  parseJsonBody,
  validationErrorResponse,
  WALLET_CHECKPOINT_SELECT,
} from '../../checkpoints/helpers';
import {
  walletCheckpointCreateSchema,
  walletIdSchema,
} from '../../checkpoints/schema';
import type { WalletCheckpointRow } from '../../checkpoints/types';
import { getAccessibleWallet } from '../../wallet-access';

type Params = {
  params: Promise<{
    walletId: string;
    wsId: string;
  }>;
};

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { walletId, wsId } = await params;
  const walletIdResult = walletIdSchema.safeParse(walletId);

  if (!walletIdResult.success) {
    return NextResponse.json({ message: 'Invalid wallet ID' }, { status: 400 });
  }

  const access = await getAccessibleWallet({
    req,
    wsId,
    walletId,
    requiredPermission: 'view_transactions',
    select: 'id,currency,balance',
    authContext,
  });

  if (access.response) {
    return access.response;
  }

  const limit = getCheckpointLimit(req);
  let checkpointWindowStart: string | undefined;
  try {
    // A checkpoint gives the balance of its time, so it is hidden with it.
    const hidden = await listHiddenBalanceWallets(access.context, [walletId]);
    if (isBalanceHidden(hidden, walletId)) {
      return NextResponse.json({
        data: [],
        intervals: [],
        is_balance_hidden: true,
        latest: null,
      });
    }

    checkpointWindowStart = await getAccessibleCheckpointWindowStart(
      access.context,
      walletId
    );
  } catch {
    return NextResponse.json(
      { message: 'Error fetching wallet checkpoints' },
      { status: 500 }
    );
  }

  const windowStartsByWalletId = checkpointWindowStart
    ? new Map([[walletId, checkpointWindowStart]])
    : new Map<string, string>();

  let checkpointQuery = access.context.sbAdmin
    .schema('private')
    .from('workspace_wallet_checkpoints')
    .select(WALLET_CHECKPOINT_SELECT)
    .eq('wallet_id', walletId);

  if (checkpointWindowStart) {
    checkpointQuery = checkpointQuery.gte('checked_at', checkpointWindowStart);
  }

  const { data, error } = await checkpointQuery
    .order('checked_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    if (isCheckpointStorageMissing(error)) {
      return NextResponse.json({
        data: [],
        intervals: [],
        latest: null,
      });
    }

    return NextResponse.json(
      { message: 'Error fetching wallet checkpoints' },
      { status: 500 }
    );
  }

  try {
    const checkpointRows = filterCheckpointRowsByWindow(
      (data ?? []) as WalletCheckpointRow[],
      windowStartsByWalletId
    );
    const checkpoints = await Promise.all(
      checkpointRows.map(async (row) =>
        normalizeCheckpoint(
          row,
          await getLedgerBalanceForCheckpointRead({
            checkedAt: row.checked_at,
            fallbackLedgerBalance: row.ledger_balance,
            sbAdmin: access.context.sbAdmin,
            walletId,
          })
        )
      )
    );
    const intervals = filterCheckpointIntervalsByWindow(
      await listCheckpointIntervals({
        limit,
        sbAdmin: access.context.sbAdmin,
        walletId,
      }),
      walletId,
      windowStartsByWalletId
    );

    return NextResponse.json({
      data: checkpoints,
      intervals,
      latest: checkpoints[0] ?? null,
    });
  } catch (error) {
    if (
      isCheckpointStorageMissing(error as { code?: string; message?: string })
    ) {
      return checkpointDatabaseErrorResponse(
        error as { code?: string; message?: string }
      );
    }

    return NextResponse.json(
      { message: 'Error calculating wallet checkpoint balances' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { walletId, wsId } = await params;
  const walletIdResult = walletIdSchema.safeParse(walletId);

  if (!walletIdResult.success) {
    return NextResponse.json({ message: 'Invalid wallet ID' }, { status: 400 });
  }

  const body = await parseJsonBody(req);
  if (body.response) {
    return body.response;
  }

  const payloadResult = walletCheckpointCreateSchema.safeParse(body.data);
  if (!payloadResult.success) {
    return validationErrorResponse(payloadResult.error);
  }

  const access = await getAccessibleWallet({
    req,
    wsId,
    walletId,
    requiredPermission: 'update_wallets',
    select: 'id,currency',
    authContext,
  });

  if (access.response) {
    return access.response;
  }

  const checkedAt = payloadResult.data.checked_at ?? new Date().toISOString();

  try {
    if (
      payloadResult.data.checked_at !== undefined &&
      !(await canAccessCheckpointAt(access.context, walletId, checkedAt))
    ) {
      return checkpointOutsideWindowResponse();
    }

    if (await isBeforeHiddenAmount(access.context, walletId, checkedAt)) {
      return checkpointBeforeHiddenAmountResponse();
    }

    const hidden = await listHiddenBalanceWallets(access.context, [walletId]);
    const ledgerBalance = await getLedgerBalanceAt({
      checkedAt,
      sbAdmin: access.context.sbAdmin,
      walletId,
    });
    const { data, error } = await access.context.sbAdmin
      .schema('private')
      .from('workspace_wallet_checkpoints')
      .insert({
        actual_balance: payloadResult.data.actual_balance,
        checked_at: checkedAt,
        created_by: access.context.userId,
        currency: String(access.wallet.currency),
        ledger_balance: ledgerBalance,
        note: payloadResult.data.note,
        wallet_id: walletId,
      })
      .select(WALLET_CHECKPOINT_SELECT)
      .single();

    if (error) {
      return checkpointDatabaseErrorResponse(error);
    }

    return NextResponse.json(
      hideCheckpointLedger(
        normalizeCheckpoint(data as WalletCheckpointRow, ledgerBalance),
        hidden
      ),
      { status: 201 }
    );
  } catch (error) {
    if (
      isCheckpointStorageMissing(error as { code?: string; message?: string })
    ) {
      return checkpointDatabaseErrorResponse(
        error as { code?: string; message?: string }
      );
    }

    return NextResponse.json(
      { message: 'Error calculating wallet checkpoint balances' },
      { status: 500 }
    );
  }
}
