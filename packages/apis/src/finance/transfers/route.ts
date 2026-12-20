import {
  canReassignFinanceWallet,
  canUseRequestedFinanceWalletOnCreate,
} from '@tuturuuu/utils/finance';
import {
  hasTransferChain,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import {
  getWorkspaceConfig,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { refusePaymentCurrencyChange } from '../invoices/currency-change';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
} from '../request-access';
import { validateTransactionTagIdsForWorkspace } from '../transactions/tag-enrichment';
import { notifyTransferIntegrityIncident } from './integrity';
import { TRANSFER_CHAIN_MESSAGES } from './linked-transaction-access';
import {
  MigrateTransferSchema,
  TransferSchema,
  UpdateTransferSchema,
} from './schemas';
import { checkTransferReplay } from './transfer-replay';
import { loadTransferWallets } from './wallet-validation';
import { guardLinkedInstrumentTransactions as guardInst } from '../instruments/linked-transaction-guard';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

const CONFIDENTIAL_TRANSACTION_SELECT =
  'id, wallet_id, is_amount_confidential, is_description_confidential, is_category_confidential';

type ExistingTransferTransaction = {
  id: string;
  is_amount_confidential?: boolean | null;
  is_category_confidential?: boolean | null;
  is_description_confidential?: boolean | null;
  wallet_id: string;
};

function isConfidentialTransaction(transaction: ExistingTransferTransaction) {
  return Boolean(
    transaction.is_amount_confidential ||
    transaction.is_description_confidential ||
    transaction.is_category_confidential
  );
}

function confidentialTransferUpdateResponse() {
  return NextResponse.json(
    {
      message: 'Insufficient permissions to update confidential transactions',
    },
    { status: 403 }
  );
}

// A transaction belongs to one transfer, because editing or deleting one side
// also changes the other.
function alreadyLinkedResponse() {
  return NextResponse.json(
    { message: 'One of these transactions already belongs to a transfer' },
    { status: 409 }
  );
}

export async function PATCH(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin } = access.context;

  if (permissions.withoutPermission('update_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const parsed = MigrateTransferSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request data', errors: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;
  const tagValidation = await validateTransactionTagIdsForWorkspace(
    sbAdmin,
    normalizedWsId,
    data.tag_ids
  );
  if (tagValidation.error)
    return NextResponse.json(
      { message: tagValidation.error.message },
      { status: tagValidation.error.status }
    );
  if (data.tag_ids !== undefined) data.tag_ids = tagValidation.tagIds;

  const takenAt =
    typeof data.taken_at === 'string'
      ? new Date(data.taken_at).toISOString()
      : data.taken_at.toISOString();
  const pairTransactionIds = [
    data.origin_transaction_id,
    data.destination_transaction_id,
  ];

  const links = await loadTransferLinks(sbAdmin, pairTransactionIds);
  if (!links) {
    return NextResponse.json(
      { message: 'Error checking transfer link' },
      { status: 500 }
    );
  }
  if (links.length > 0) return alreadyLinkedResponse();

  const { data: existingTransactions, error: existingTransactionsError } =
    await sbAdmin
      .from('wallet_transactions')
      .select(CONFIDENTIAL_TRANSACTION_SELECT)
      .in('id', pairTransactionIds);

  if (
    existingTransactionsError ||
    !existingTransactions ||
    existingTransactions.length !== 2
  ) {
    return NextResponse.json(
      { message: 'Transfer transactions not found' },
      { status: 404 }
    );
  }

  const existingOriginTransaction = existingTransactions.find(
    (transaction) => transaction.id === data.origin_transaction_id
  );
  const existingDestinationTransaction = existingTransactions.find(
    (transaction) => transaction.id === data.destination_transaction_id
  );
  if (!existingOriginTransaction || !existingDestinationTransaction) {
    return NextResponse.json(
      { message: 'Transfer transactions not found' },
      { status: 404 }
    );
  }
  const conflict = await guardInst(sbAdmin, normalizedWsId, pairTransactionIds);
  if (conflict) return conflict;

  if (
    (isConfidentialTransaction(existingOriginTransaction) ||
      isConfidentialTransaction(existingDestinationTransaction)) &&
    permissions.withoutPermission('update_confidential_transactions')
  ) {
    return confidentialTransferUpdateResponse();
  }

  if (
    !canReassignFinanceWallet({
      permissions,
      currentWalletId: existingOriginTransaction.wallet_id,
      requestedWalletId: data.origin_wallet_id,
    }) ||
    !canReassignFinanceWallet({
      permissions,
      currentWalletId: existingDestinationTransaction.wallet_id,
      requestedWalletId: data.destination_wallet_id,
    })
  ) {
    return NextResponse.json(
      {
        message: 'Insufficient permissions to change wallets for transfers',
      },
      { status: 403 }
    );
  }

  const wallets = await loadTransferWallets(
    access.context,
    data,
    'update_transactions',
    [
      existingOriginTransaction.wallet_id,
      existingDestinationTransaction.wallet_id,
    ]
  );
  if (wallets.response) return wallets.response;
  const deniedCurrency = await refusePaymentCurrencyChange(
    sbAdmin,
    normalizedWsId,
    [
      {
        currentWalletId: existingOriginTransaction.wallet_id,
        transactionId: data.origin_transaction_id,
        walletId: data.origin_wallet_id,
      },
      {
        currentWalletId: existingDestinationTransaction.wallet_id,
        transactionId: data.destination_transaction_id,
        walletId: data.destination_wallet_id,
      },
    ]
  );
  if (deniedCurrency) return deniedCurrency;
  const { originWallet, destWallet } = wallets;

  const isCrossCurrency =
    originWallet.currency.toUpperCase() !== destWallet.currency.toUpperCase();

  if (isCrossCurrency && !data.destination_amount) {
    return NextResponse.json(
      {
        message: 'Destination amount is required for cross-currency transfers',
      },
      { status: 400 }
    );
  }

  const destinationAmount = isCrossCurrency
    ? data.destination_amount!
    : data.amount;

  const linkPayload = {
    from_transaction_id: data.origin_transaction_id,
    to_transaction_id: data.destination_transaction_id,
  };
  const { error: linkError } = await sbAdmin
    .from('workspace_wallet_transfers')
    .insert(linkPayload);

  // Another request linked one of the rows after the check above.
  if (linkError?.code === '23505') return alreadyLinkedResponse();
  if (linkError) {
    return NextResponse.json(
      { message: 'Error linking transfer transactions' },
      { status: 500 }
    );
  }

  const originUpdate: {
    id: string;
    amount: number;
    description?: string;
    wallet_id: string;
    category_id: null;
    taken_at: string;
    report_opt_in?: boolean;
  } = {
    id: data.origin_transaction_id,
    amount: -Math.abs(data.amount),
    description: data.description,
    wallet_id: data.origin_wallet_id,
    category_id: null,
    taken_at: takenAt,
  };

  const destinationUpdate: {
    id: string;
    amount: number;
    description?: string;
    wallet_id: string;
    category_id: null;
    taken_at: string;
    report_opt_in?: boolean;
  } = {
    id: data.destination_transaction_id,
    amount: Math.abs(destinationAmount),
    description: data.description,
    wallet_id: data.destination_wallet_id,
    category_id: null,
    taken_at: takenAt,
  };

  if (data.report_opt_in !== undefined) {
    originUpdate.report_opt_in = data.report_opt_in;
    destinationUpdate.report_opt_in = data.report_opt_in;
  }

  const { error: updateError } = await sbAdmin
    .from('wallet_transactions')
    .upsert([originUpdate, destinationUpdate], { onConflict: 'id' });

  if (updateError) {
    notifyTransferIntegrityIncident({
      wsId: normalizedWsId,
      fromTransactionId: linkPayload.from_transaction_id,
      toTransactionId: linkPayload.to_transaction_id,
      updateError: updateError.message,
    });
    return NextResponse.json(
      { message: 'Error updating transfer transactions' },
      { status: 500 }
    );
  }

  if (data.tag_ids !== undefined) {
    const { error: deleteTagError } = await sbAdmin
      .from('wallet_transaction_tags')
      .delete()
      .in('transaction_id', pairTransactionIds);

    if (!deleteTagError && data.tag_ids.length > 0) {
      const tagInserts = data.tag_ids.flatMap((tagId) => [
        { transaction_id: data.origin_transaction_id, tag_id: tagId },
        { transaction_id: data.destination_transaction_id, tag_id: tagId },
      ]);

      await sbAdmin.from('wallet_transaction_tags').insert(tagInserts);
    }
  }

  return NextResponse.json({
    message: 'success',
    from_transaction_id: data.origin_transaction_id,
    to_transaction_id: data.destination_transaction_id,
  });
}

export async function PUT(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin } = access.context;

  const { withoutPermission } = permissions;

  if (withoutPermission('update_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const parsed = UpdateTransferSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request data', errors: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;
  const tagValidation = await validateTransactionTagIdsForWorkspace(
    sbAdmin,
    normalizedWsId,
    data.tag_ids
  );
  if (tagValidation.error)
    return NextResponse.json(
      { message: tagValidation.error.message },
      { status: tagValidation.error.status }
    );
  if (data.tag_ids !== undefined) data.tag_ids = tagValidation.tagIds;

  const takenAt =
    typeof data.taken_at === 'string'
      ? new Date(data.taken_at).toISOString()
      : data.taken_at.toISOString();

  const pairTransactionIds = [
    data.origin_transaction_id,
    data.destination_transaction_id,
  ];

  const links = await loadTransferLinks(sbAdmin, pairTransactionIds);
  if (!links) {
    return NextResponse.json(
      { message: 'Error checking transfer link' },
      { status: 500 }
    );
  }
  const isTransfer = links.some(
    (link) =>
      pairTransactionIds.includes(link.from_transaction_id) &&
      pairTransactionIds.includes(link.to_transaction_id)
  );
  if (!isTransfer) {
    return NextResponse.json(
      { message: 'Transfer not found' },
      { status: 404 }
    );
  }
  // The database would pass the new values on to the rows of the other transfer.
  if (hasTransferChain(links)) {
    return NextResponse.json(
      { message: TRANSFER_CHAIN_MESSAGES.update },
      { status: 409 }
    );
  }

  const { data: existingTransferTransactions, error: existingTransferError } =
    await sbAdmin
      .from('wallet_transactions')
      .select(CONFIDENTIAL_TRANSACTION_SELECT)
      .in('id', pairTransactionIds);

  if (
    existingTransferError ||
    !existingTransferTransactions ||
    existingTransferTransactions.length !== 2
  ) {
    return NextResponse.json(
      { message: 'Transfer transactions not found' },
      { status: 404 }
    );
  }

  const existingOriginTransaction = existingTransferTransactions.find(
    (transaction) => transaction.id === data.origin_transaction_id
  );
  const existingDestinationTransaction = existingTransferTransactions.find(
    (transaction) => transaction.id === data.destination_transaction_id
  );
  if (!existingOriginTransaction || !existingDestinationTransaction) {
    return NextResponse.json(
      { message: 'Transfer transactions not found' },
      { status: 404 }
    );
  }
  const conflict = await guardInst(sbAdmin, normalizedWsId, pairTransactionIds);
  if (conflict) return conflict;

  if (
    (isConfidentialTransaction(existingOriginTransaction) ||
      isConfidentialTransaction(existingDestinationTransaction)) &&
    withoutPermission('update_confidential_transactions')
  ) {
    return confidentialTransferUpdateResponse();
  }

  if (
    !canReassignFinanceWallet({
      permissions,
      currentWalletId: existingOriginTransaction.wallet_id,
      requestedWalletId: data.origin_wallet_id,
    }) ||
    !canReassignFinanceWallet({
      permissions,
      currentWalletId: existingDestinationTransaction.wallet_id,
      requestedWalletId: data.destination_wallet_id,
    })
  ) {
    return NextResponse.json(
      {
        message: 'Insufficient permissions to change wallets for transfers',
      },
      { status: 403 }
    );
  }

  const wallets = await loadTransferWallets(
    access.context,
    data,
    'update_transactions',
    [
      existingOriginTransaction.wallet_id,
      existingDestinationTransaction.wallet_id,
    ]
  );
  if (wallets.response) return wallets.response;
  const deniedCurrency = await refusePaymentCurrencyChange(
    sbAdmin,
    normalizedWsId,
    [
      {
        currentWalletId: existingOriginTransaction.wallet_id,
        transactionId: data.origin_transaction_id,
        walletId: data.origin_wallet_id,
      },
      {
        currentWalletId: existingDestinationTransaction.wallet_id,
        transactionId: data.destination_transaction_id,
        walletId: data.destination_wallet_id,
      },
    ]
  );
  if (deniedCurrency) return deniedCurrency;
  const { originWallet, destWallet } = wallets;

  const isCrossCurrency =
    originWallet.currency.toUpperCase() !== destWallet.currency.toUpperCase();

  if (isCrossCurrency && !data.destination_amount) {
    return NextResponse.json(
      {
        message: 'Destination amount is required for cross-currency transfers',
      },
      { status: 400 }
    );
  }

  const destinationAmount = isCrossCurrency
    ? data.destination_amount!
    : data.amount;

  const originUpdate: {
    id: string;
    amount: number;
    description?: string;
    wallet_id: string;
    category_id: null;
    taken_at: string;
    report_opt_in?: boolean;
  } = {
    id: data.origin_transaction_id,
    amount: -Math.abs(data.amount),
    description: data.description,
    wallet_id: data.origin_wallet_id,
    category_id: null,
    taken_at: takenAt,
  };

  const destinationUpdate: {
    id: string;
    amount: number;
    description?: string;
    wallet_id: string;
    category_id: null;
    taken_at: string;
    report_opt_in?: boolean;
  } = {
    id: data.destination_transaction_id,
    amount: Math.abs(destinationAmount),
    description: data.description,
    wallet_id: data.destination_wallet_id,
    category_id: null,
    taken_at: takenAt,
  };

  if (data.report_opt_in !== undefined) {
    originUpdate.report_opt_in = data.report_opt_in;
    destinationUpdate.report_opt_in = data.report_opt_in;
  }

  const { error: updateError } = await sbAdmin
    .from('wallet_transactions')
    .upsert([originUpdate, destinationUpdate], { onConflict: 'id' });

  if (updateError) {
    console.error('Error updating transfer transactions:', updateError);
    return NextResponse.json(
      { message: 'Error updating transfer' },
      { status: 500 }
    );
  }

  if (data.tag_ids !== undefined) {
    const txIds = [data.origin_transaction_id, data.destination_transaction_id];

    const { error: deleteTagError } = await sbAdmin
      .from('wallet_transaction_tags')
      .delete()
      .in('transaction_id', txIds);

    if (!deleteTagError && data.tag_ids.length > 0) {
      const tagInserts = data.tag_ids.flatMap((tagId) => [
        { transaction_id: data.origin_transaction_id, tag_id: tagId },
        { transaction_id: data.destination_transaction_id, tag_id: tagId },
      ]);

      const { error: insertTagError } = await sbAdmin
        .from('wallet_transaction_tags')
        .insert(tagInserts);

      if (insertTagError) {
        console.error('Error updating transfer tags:', insertTagError);
      }
    } else if (deleteTagError) {
      console.error('Error clearing transfer tags:', deleteTagError);
    }
  }

  return NextResponse.json({ message: 'success' });
}

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, supabase, user } =
    access.context;

  const { withoutPermission } = permissions;

  if (withoutPermission('create_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const defaultWalletId = await getWorkspaceConfig(
    normalizedWsId,
    'default_wallet_id'
  );

  // Get virtual_user_id for this workspace
  let { data: wsUser } = await supabase
    .from('workspace_user_linked_users')
    .select('virtual_user_id')
    .eq('platform_user_id', user.id)
    .eq('ws_id', normalizedWsId)
    .single();

  if (!wsUser?.virtual_user_id) {
    // Auto-repair link if missing
    const membership = await verifyWorkspaceMembershipType({
      wsId: normalizedWsId,
      userId: user.id,
      supabase,
    });

    if (!membership.ok) {
      return NextResponse.json(
        { message: 'User is not a member of this workspace' },
        { status: 403 }
      );
    }

    try {
      await sbAdmin.rpc('ensure_workspace_user_link', {
        target_user_id: user.id,
        target_ws_id: normalizedWsId,
      });

      const { data: repairedUser } = await supabase
        .from('workspace_user_linked_users')
        .select('virtual_user_id')
        .eq('platform_user_id', user.id)
        .eq('ws_id', normalizedWsId)
        .single();

      wsUser = repairedUser;
    } catch (repairError) {
      console.error('Failed to auto-repair workspace user link:', repairError);
    }
  }

  if (!wsUser?.virtual_user_id) {
    return NextResponse.json(
      { message: 'User not found in workspace' },
      { status: 403 }
    );
  }

  const parsed = TransferSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request data', errors: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;
  const tagValidation = await validateTransactionTagIdsForWorkspace(
    sbAdmin,
    normalizedWsId,
    data.tag_ids
  );
  if (tagValidation.error)
    return NextResponse.json(
      { message: tagValidation.error.message },
      { status: tagValidation.error.status }
    );
  if (data.tag_ids !== undefined) data.tag_ids = tagValidation.tagIds;

  const takenAt =
    typeof data.taken_at === 'string'
      ? new Date(data.taken_at).toISOString()
      : data.taken_at.toISOString();

  if (
    !canUseRequestedFinanceWalletOnCreate({
      permissions,
      defaultWalletId,
      requestedWalletId: data.origin_wallet_id,
    }) ||
    !canUseRequestedFinanceWalletOnCreate({
      permissions,
      defaultWalletId,
      requestedWalletId: data.destination_wallet_id,
    })
  ) {
    return NextResponse.json(
      {
        message:
          'Insufficient permissions to override the default wallet for new transactions',
      },
      { status: 403 }
    );
  }

  // Validate both wallets belong to this workspace
  const wallets = await loadTransferWallets(
    access.context,
    data,
    'create_transactions',
    [],
    defaultWalletId
  );
  if (wallets.response) return wallets.response;
  const { originWallet, destWallet } = wallets;

  const isCrossCurrency =
    originWallet.currency.toUpperCase() !== destWallet.currency.toUpperCase();

  // For cross-currency transfers, destination_amount is required
  if (isCrossCurrency && !data.destination_amount) {
    return NextResponse.json(
      {
        message: 'Destination amount is required for cross-currency transfers',
      },
      { status: 400 }
    );
  }

  const destinationAmount = isCrossCurrency
    ? data.destination_amount!
    : data.amount;

  const replayResponse = await checkTransferReplay({
    context: access.context,
    data,
  });
  if (replayResponse) return replayResponse;

  // Create "from" transaction (negative amount = outflow)
  const { data: fromTx, error: fromErr } = await sbAdmin
    .from('wallet_transactions')
    .insert({
      ...(data.client_origin_transaction_id && {
        id: data.client_origin_transaction_id,
      }),
      amount: -Math.abs(data.amount),
      description: data.description,
      wallet_id: data.origin_wallet_id,
      category_id: null,
      taken_at: takenAt,
      report_opt_in: data.report_opt_in ?? false,
      creator_id: wsUser.virtual_user_id,
      platform_creator_id: user.id,
    })
    .select('id')
    .single();

  if (fromErr || !fromTx) {
    console.error('Error creating from-transaction:', fromErr);
    return NextResponse.json(
      { message: 'Error creating transfer' },
      { status: 500 }
    );
  }

  // Create "to" transaction (positive amount = inflow)
  const { data: toTx, error: toErr } = await sbAdmin
    .from('wallet_transactions')
    .insert({
      ...(data.client_destination_transaction_id && {
        id: data.client_destination_transaction_id,
      }),
      amount: Math.abs(destinationAmount),
      description: data.description,
      wallet_id: data.destination_wallet_id,
      category_id: null,
      taken_at: takenAt,
      report_opt_in: data.report_opt_in ?? false,
      creator_id: wsUser.virtual_user_id,
      platform_creator_id: user.id,
    })
    .select('id')
    .single();

  if (toErr || !toTx) {
    console.error('Error creating to-transaction:', toErr);
    // Clean up the from-transaction
    await sbAdmin.from('wallet_transactions').delete().eq('id', fromTx.id);
    return NextResponse.json(
      { message: 'Error creating transfer' },
      { status: 500 }
    );
  }

  // Link transactions in workspace_wallet_transfers
  // Use admin client to bypass the same-abs-amount RLS check for cross-currency
  const { error: linkErr } = await sbAdmin
    .from('workspace_wallet_transfers')
    .insert({
      from_transaction_id: fromTx.id,
      to_transaction_id: toTx.id,
    });

  if (linkErr) {
    console.error('Error linking transfer transactions:', linkErr);
    // Validate user still has access to both transactions before admin cleanup
    const { data: rollbackValidationRows, error: rollbackValidationError } =
      await sbAdmin
        .from('wallet_transactions')
        .select('id')
        .in('id', [fromTx.id, toTx.id]);

    const rollbackValidationFailed =
      !!rollbackValidationError ||
      !rollbackValidationRows ||
      rollbackValidationRows.length !== 2;

    // Clean up both transactions with admin client to bypass auth.uid() trigger paths
    const deleteTransfersResult = await sbAdmin
      .from('wallet_transactions')
      .delete()
      .in('id', [fromTx.id, toTx.id]);

    if (rollbackValidationFailed || deleteTransfersResult.error) {
      const cleanupDetails = [
        rollbackValidationFailed
          ? rollbackValidationError?.message ||
            'Rollback validation did not return both transfer rows'
          : null,
        deleteTransfersResult.error?.message,
      ]
        .filter(Boolean)
        .join(' | ');

      notifyTransferIntegrityIncident({
        wsId: normalizedWsId,
        fromTransactionId: fromTx.id,
        toTransactionId: toTx.id,
        linkError: linkErr.message,
        cleanupError: cleanupDetails,
      });

      return NextResponse.json(
        {
          message: 'Transfer rollback integrity error',
          fromTransactionId: fromTx.id,
          toTransactionId: toTx.id,
          linkError: linkErr.message,
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { message: 'Error creating transfer link' },
      { status: 500 }
    );
  }

  // Apply tags to both transactions
  if (data.tag_ids && data.tag_ids.length > 0) {
    const tagInserts = data.tag_ids.flatMap((tagId) => [
      { transaction_id: fromTx.id, tag_id: tagId },
      { transaction_id: toTx.id, tag_id: tagId },
    ]);

    const { error: tagError } = await sbAdmin
      .from('wallet_transaction_tags')
      .insert(tagInserts);

    if (tagError) {
      console.error('Error adding tags to transfer:', tagError);
    }
  }

  return NextResponse.json({
    message: 'success',
    from_transaction_id: fromTx.id,
    to_transaction_id: toTx.id,
  });
}
