import {
  hideWalletBalances,
  isBalanceHidden,
  listHiddenBalanceWallets,
} from '@tuturuuu/utils/finance/hidden-balances';
import { deleteUnlinkedWallet } from '@tuturuuu/utils/finance/safe-delete';
import { getWorkspaceConfig } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import type { FinanceRouteAuthContext } from '../../request-access';
import { attachWalletAuditData } from '../audit-balance';
import { getAccessibleCheckpointWindowStart } from '../checkpoints/access';
import { flattenWalletCreditData, getAccessibleWallet } from '../wallet-access';
import { parseWalletPayload } from '../wallet-payload';

interface Params {
  params: Promise<{
    walletId: string;
    wsId: string;
  }>;
}

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { walletId: id, wsId } = await params;
  const result = await getAccessibleWallet({
    req,
    wsId,
    walletId: id,
    requiredPermission: 'view_transactions',
    select: '*, credit_wallets(limit, statement_date, payment_date)',
    authContext,
  });

  if (result.response) {
    return result.response;
  }

  const wallet = flattenWalletCreditData(result.wallet);
  const { permissions, sbAdmin } = result.context;
  const withoutCheckpointData = async () => {
    try {
      const [shown] = await hideWalletBalances({ permissions, sbAdmin }, [
        { ...wallet, id: result.wallet.id },
      ]);
      return NextResponse.json(shown);
    } catch {
      return NextResponse.json(
        { message: 'Error fetching wallet' },
        { status: 500 }
      );
    }
  };
  let windowStart: string | undefined;

  try {
    windowStart = await getAccessibleCheckpointWindowStart(result.context, id);
  } catch {
    // Without a known window, leave the checkpoint data out.
    return withoutCheckpointData();
  }

  const auditResult = await attachWalletAuditData(
    sbAdmin,
    [wallet],
    // Keyed by the stored ID, whatever spelling the URL used.
    new Map(windowStart ? [[String(result.wallet.id), windowStart]] : []),
    permissions
  );

  if (auditResult.error) {
    return withoutCheckpointData();
  }

  return NextResponse.json(auditResult.data[0]);
}

export async function PUT(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const parsed = await parseWalletPayload(req);

  if (parsed.response) {
    return parsed.response;
  }

  const data = parsed.data;
  const { walletId: id, wsId } = await params;
  const access = await getAccessibleWallet({
    req,
    wsId,
    walletId: id,
    requiredPermission: 'update_wallets',
    select: 'id',
    authContext,
  });

  if (access.response) {
    return access.response;
  }

  if (data.balance !== undefined) {
    try {
      const hidden = await listHiddenBalanceWallets(access.context, [id]);
      if (isBalanceHidden(hidden, id)) {
        return NextResponse.json(
          {
            code: 'WALLET_BALANCE_HIDDEN',
            message: 'The balance of this wallet is hidden from you',
          },
          { status: 403 }
        );
      }
    } catch {
      return NextResponse.json(
        { message: 'Error updating workspace wallets' },
        { status: 500 }
      );
    }
  }

  // New transactions and invoices default to this wallet, and members without
  // wallet-change rights cannot pick another, so it must stay active.
  if (data.archived === true) {
    const defaultWalletId = await getWorkspaceConfig(
      access.context.normalizedWsId,
      'default_wallet_id'
    );
    const walletId = String(access.wallet?.id ?? id);
    if (defaultWalletId?.toLowerCase() === walletId.toLowerCase()) {
      return NextResponse.json(
        {
          code: 'DEFAULT_WALLET_ARCHIVE',
          message: 'Choose another default wallet before archiving this one',
        },
        { status: 409 }
      );
    }
  }

  // Extract credit-specific fields before updating the wallet
  const { archived, limit, statement_date, payment_date, ...walletFields } =
    data;
  const walletData =
    archived === undefined
      ? walletFields
      : {
          ...walletFields,
          archived_at: archived ? new Date().toISOString() : null,
        };

  const { data: updatedWallet, error } = await access.context.sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .update(walletData)
    .select('id')
    .eq('id', id)
    .eq('ws_id', access.context.normalizedWsId)
    .maybeSingle();

  if (error) {
    console.log(error);
    return NextResponse.json(
      { message: 'Error updating workspace wallets' },
      { status: 500 }
    );
  }

  if (!updatedWallet) {
    return NextResponse.json({ message: 'Wallet not found' }, { status: 404 });
  }

  // Handle credit wallet data based on type
  if (data.type === 'CREDIT') {
    const { error: creditError } = await access.context.sbAdmin
      .from('credit_wallets')
      .upsert({
        wallet_id: id,
        statement_date,
        payment_date,
        limit,
      });

    if (creditError) {
      console.log(creditError);
      return NextResponse.json(
        { message: 'Error updating credit wallet data' },
        { status: 500 }
      );
    }
  } else if (data.type === 'STANDARD') {
    // Remove credit data if switching from CREDIT to STANDARD
    const deleteResult = await access.context.sbAdmin
      .from('credit_wallets')
      .delete()
      .eq('wallet_id', id);

    if (deleteResult.error) {
      console.error('Failed to delete credit wallet details', {
        walletId: id,
        workspaceId: access.context.normalizedWsId,
        error: deleteResult.error,
      });
      return NextResponse.json(
        { message: 'Error deleting credit wallet data' },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ message: 'success' });
}

export async function DELETE(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { walletId: id, wsId } = await params;
  const access = await getAccessibleWallet({
    req,
    wsId,
    walletId: id,
    requiredPermission: 'delete_wallets',
    select: 'id',
    authContext,
  });

  if (access.response) {
    return access.response;
  }

  const failure = await deleteUnlinkedWallet({
    canManageFinance:
      !access.context.permissions.withoutPermission('manage_finance'),
    db: access.context.sbAdmin,
    sbAdmin: access.context.sbAdmin,
    walletId: id,
    wsId: access.context.normalizedWsId,
  });

  if (failure) {
    const { status, ...body } = failure;
    return NextResponse.json(body, { status });
  }

  return NextResponse.json({ message: 'success' });
}
