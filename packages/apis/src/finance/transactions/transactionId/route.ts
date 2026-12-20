import { visibleReportWallet } from '../../report-access';
import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { canReassignFinanceWallet } from '@tuturuuu/utils/finance';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
} from '../../request-access';
import {
  validateFinanceReferences,
  validateFinanceWalletWriteAccess,
} from '../../workspace-references';
import {
  enrichTransactionsWithTags,
  validateTransactionTagIdsForWorkspace,
} from '../tag-enrichment';
import { loadInventoryTransactionSource } from './inventory-source';

// Helper function to verify transaction belongs to workspace
async function verifyTransactionWorkspace(
  transactionId: string,
  wsId: string,
  supabase?: TypedSupabaseClient
) {
  const sbClient = supabase || (await createAdminClient());
  const { data, error } = await sbClient
    .from('wallet_transactions')
    .select('id, wallet_id')
    .eq('id', transactionId)
    .single();
  if (error || !data) {
    console.error('Error verifying transaction workspace:', {
      transactionId,
      wsId,
      error: error?.message,
    });
    return null;
  }
  const { data: wallet, error: walletError } = await sbClient
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('id', data.wallet_id)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (walletError || !wallet) {
    console.error('Error verifying transaction wallet workspace:', {
      transactionId,
      wsId,
      error: walletError?.message,
    });
    return null;
  }
  return data;
}
interface Params {
  params: Promise<{
    transactionId: string;
    wsId: string;
  }>;
}
interface DeleteTransactionOptions {
  authContext?: FinanceRouteAuthContext;
  onBeforeDeleteFiles?: (input: {
    request: Request;
    transactionId: string;
    wsId: string;
  }) => Promise<void> | void;
}
const TransactionUpdateSchema = z.object({
  description: z.string().optional(),
  amount: z.number().optional(),
  origin_wallet_id: z.guid().optional(),
  category_id: z.guid().optional(),
  taken_at: z.string().or(z.date()).optional(),
  report_opt_in: z.boolean().optional(),
  exclude_from_everyday_override: z.boolean().nullable().optional(),
  tag_ids: z.array(z.guid()).optional(),
  is_amount_confidential: z.boolean().optional(),
  is_description_confidential: z.boolean().optional(),
  is_category_confidential: z.boolean().optional(),
});
const TransactionRouteParamsSchema = z.object({
  transactionId: z.guid(),
  wsId: z.string().trim().min(1),
});
export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const paramsValidation = TransactionRouteParamsSchema.safeParse(await params);
  if (!paramsValidation.success) {
    return NextResponse.json(
      { message: 'Invalid transaction or workspace ID' },
      { status: 400 }
    );
  }
  const { transactionId, wsId } = paramsValidation.data;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) {
    return access.response;
  }
  const { normalizedWsId, permissions, sbAdmin, supabase, user } =
    access.context;
  const { withoutPermission } = permissions;
  if (withoutPermission('view_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }
  // Verify transaction belongs to workspace and fetch full data
  const transaction = await verifyTransactionWorkspace(
    transactionId,
    normalizedWsId,
    sbAdmin
  );
  if (!transaction) {
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }
  // Use redaction function to get transaction with permission-based field redaction
  const { data, error } = await supabase.rpc(
    'get_wallet_transactions_with_permissions',
    {
      p_ws_id: normalizedWsId,
      p_user_id: user.id,
      p_transaction_ids: [transactionId],
    }
  );
  if (error || !data || data.length === 0) {
    console.error('Error fetching transaction:', {
      transactionId,
      error: error?.message,
    });
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }

  const transactionRow = data[0];
  if (!transactionRow) {
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }

  const { data: enrichedTransactions, error: tagError } =
    await enrichTransactionsWithTags(sbAdmin, [transactionRow], normalizedWsId);

  if (tagError) {
    console.error('Error enriching transaction tags:', {
      transactionId,
      error: tagError.message,
    });
    return NextResponse.json(
      { message: 'Error fetching transaction tags' },
      { status: 500 }
    );
  }

  const source = await loadInventoryTransactionSource(
    sbAdmin,
    transactionId,
    normalizedWsId
  );
  return NextResponse.json({
    ...(enrichedTransactions?.[0] ?? transactionRow),
    source: source ?? undefined,
  });
}

export async function PUT(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  const paramsValidation = TransactionRouteParamsSchema.safeParse(await params);

  if (!paramsValidation.success) {
    return NextResponse.json(
      { message: 'Invalid transaction or workspace ID' },
      { status: 400 }
    );
  }
  const { transactionId, wsId } = paramsValidation.data;
  const access = await getFinanceRouteContext(req, wsId, authContext);

  const parsed = TransactionUpdateSchema.safeParse(await req.json());

  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request data', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (access.response) {
    return access.response;
  }

  const { normalizedWsId, permissions, sbAdmin } = access.context;
  const { withoutPermission } = permissions;

  if (
    data.exclude_from_everyday_override !== undefined &&
    withoutPermission('view_transactions')
  )
    return NextResponse.json(
      { message: 'Transaction unavailable' },
      { status: 404 }
    );
  if (withoutPermission('update_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  // Verify transaction belongs to workspace
  const transaction = await verifyTransactionWorkspace(
    transactionId,
    normalizedWsId,
    sbAdmin
  );

  if (!transaction) {
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }

  const { data: existingTransaction, error: existingTransactionError } =
    await sbAdmin
      .from('wallet_transactions')
      .select('id, wallet_id')
      .eq('id', transactionId)
      .maybeSingle();

  if (existingTransactionError) {
    return NextResponse.json(
      { message: 'Error loading transaction' },
      { status: 500 }
    );
  }

  if (!existingTransaction) {
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }

  const source = await loadInventoryTransactionSource(
    sbAdmin,
    transactionId,
    normalizedWsId
  );
  if (source && (data.amount !== undefined || data.taken_at !== undefined)) {
    return NextResponse.json(
      {
        message:
          'Provider-linked transaction amounts and occurrence dates are immutable',
      },
      { status: 400 }
    );
  }

  const newData = {
    ...data,
    wallet_id: data.origin_wallet_id,
  };

  delete newData.origin_wallet_id;
  const tagIds = newData.tag_ids;
  delete newData.tag_ids;

  // Check if confidential fields are being modified
  const isModifyingConfidential =
    newData.is_amount_confidential !== undefined ||
    newData.is_description_confidential !== undefined ||
    newData.is_category_confidential !== undefined;

  // If updating confidential fields, check permission
  if (
    isModifyingConfidential &&
    withoutPermission('update_confidential_transactions')
  ) {
    return NextResponse.json(
      {
        message: 'Insufficient permissions to update confidential transactions',
      },
      { status: 403 }
    );
  }

  // Fetch existing transaction to check if it's already confidential
  const { data: existingTx } = await sbAdmin
    .from('wallet_transactions')
    .select(
      'is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .eq('id', transactionId)
    .single();

  if (newData.exclude_from_everyday_override !== undefined) {
    if (!existingTx)
      return NextResponse.json(
        { message: 'Transaction unavailable' },
        { status: 409 }
      );
    if (!z.guid().safeParse(transactionId).success)
      return NextResponse.json(
        { message: 'Invalid transaction' },
        { status: 400 }
      );
    const visibleWallet = await visibleReportWallet(
      access.context.supabase,
      normalizedWsId,
      access.context.user.id,
      transactionId,
      permissions
    );
    if (!visibleWallet || visibleWallet !== transaction.wallet_id)
      return NextResponse.json(
        { message: 'Transaction unavailable' },
        { status: 404 }
      );
    const link = await sbAdmin
      .from('workspace_wallet_transfers')
      .select('from_transaction_id')
      .or(
        `from_transaction_id.eq.${transactionId},to_transaction_id.eq.${transactionId}`
      )
      .limit(1);
    if (link.error || !link.data || link.data.length)
      return NextResponse.json(
        { message: 'Cannot classify this transaction' },
        { status: 409 }
      );
  }
  const isAlreadyConfidential =
    existingTx?.is_amount_confidential ||
    existingTx?.is_description_confidential ||
    existingTx?.is_category_confidential;

  // If transaction is already confidential, require permission to update
  if (
    isAlreadyConfidential &&
    withoutPermission('update_confidential_transactions')
  ) {
    return NextResponse.json(
      {
        message: 'Insufficient permissions to update confidential transactions',
      },
      { status: 403 }
    );
  }

  // Verify new wallet belongs to workspace if being changed
  if (newData.wallet_id) {
    const { data: walletCheck, error: walletError } = await sbAdmin
      .schema('private')
      .from('workspace_wallets')
      .select('id, currency')
      .eq('id', newData.wallet_id)
      .eq('ws_id', normalizedWsId)
      .maybeSingle();

    if (walletError) {
      return NextResponse.json(
        { message: 'Error checking wallet' },
        { status: 500 }
      );
    }
    if (!walletCheck) {
      return NextResponse.json({ message: 'Invalid wallet' }, { status: 403 });
    }
    if (
      source &&
      walletCheck.currency.toUpperCase() !== source.currency.toUpperCase()
    ) {
      return NextResponse.json(
        { message: 'Provider-linked transactions cannot change currency' },
        { status: 400 }
      );
    }
  }

  if (
    !canReassignFinanceWallet({
      permissions,
      currentWalletId: existingTransaction.wallet_id,
      requestedWalletId: newData.wallet_id,
    })
  ) {
    return NextResponse.json(
      {
        message:
          'Insufficient permissions to change the wallet for transactions',
      },
      { status: 403 }
    );
  }

  if (newData.category_id) {
    const { data: category, error: categoryError } = await sbAdmin
      .from('transaction_categories')
      .select('id')
      .eq('id', newData.category_id)
      .eq('ws_id', normalizedWsId)
      .maybeSingle();

    if (categoryError) {
      return NextResponse.json(
        { message: 'Error checking transaction category' },
        { status: 500 }
      );
    }
    if (!category) {
      return NextResponse.json(
        { message: 'Invalid category' },
        { status: 403 }
      );
    }
  }

  const deniedWallet = await validateFinanceWalletWriteAccess(
    access.context,
    [
      existingTransaction.wallet_id,
      ...(newData.wallet_id ? [newData.wallet_id] : []),
    ],
    'update_transactions'
  );
  if (deniedWallet) return deniedWallet;
  const invalidCategory = await validateFinanceReferences(
    sbAdmin,
    normalizedWsId,
    { category_id: data.category_id }
  );
  if (invalidCategory) return invalidCategory;

  const tagValidation = await validateTransactionTagIdsForWorkspace(
    sbAdmin,
    normalizedWsId,
    tagIds
  );
  if (tagValidation.error) {
    return NextResponse.json(
      { message: tagValidation.error.message },
      { status: tagValidation.error.status }
    );
  }

  // Build update payload conditionally - only include fields that are provided
  const updatePayload: any = {};

  if (newData.amount !== undefined) {
    updatePayload.amount = newData.amount;
  }
  if (newData.description !== undefined) {
    updatePayload.description = newData.description;
  }
  if (newData.wallet_id !== undefined) {
    updatePayload.wallet_id = newData.wallet_id;
  }
  if (newData.category_id !== undefined) {
    updatePayload.category_id = newData.category_id;
  }
  if (newData.taken_at !== undefined) {
    updatePayload.taken_at =
      typeof newData.taken_at === 'string'
        ? new Date(newData.taken_at).toISOString()
        : newData.taken_at instanceof Date
          ? newData.taken_at.toISOString()
          : newData.taken_at;
  }
  if (newData.exclude_from_everyday_override !== undefined) {
    updatePayload.exclude_from_everyday_override =
      newData.exclude_from_everyday_override;
  }
  if (newData.report_opt_in !== undefined) {
    updatePayload.report_opt_in = newData.report_opt_in;
  }
  if (newData.is_amount_confidential !== undefined) {
    updatePayload.is_amount_confidential = newData.is_amount_confidential;
  }
  if (newData.is_description_confidential !== undefined) {
    updatePayload.is_description_confidential =
      newData.is_description_confidential;
  }
  if (newData.is_category_confidential !== undefined) {
    updatePayload.is_category_confidential = newData.is_category_confidential;
  }

  const update = sbAdmin
    .from('wallet_transactions')
    .update(updatePayload)
    .eq('id', transactionId);
  const writesScope = newData.exclude_from_everyday_override !== undefined;
  const { error, data: updated } = writesScope
    ? await update
        .eq('wallet_id', transaction.wallet_id)
        .select('id')
        .maybeSingle()
    : await update;
  if (writesScope && !error && !updated)
    return NextResponse.json(
      { message: 'Transaction changed' },
      { status: 409 }
    );

  if (error) {
    console.error('Error updating transaction:', {
      transactionId: transactionId,
      error: error.message,
    });
    return NextResponse.json(
      { message: 'Error updating transaction' },
      { status: 500 }
    );
  }

  // Handle tags if provided
  if (tagIds !== undefined) {
    // First, delete existing tags
    await sbAdmin
      .from('wallet_transaction_tags')
      .delete()
      .eq('transaction_id', transactionId);

    // Then insert new tags if any
    if (tagValidation.tagIds.length > 0) {
      const tagInserts = tagValidation.tagIds.map((tagId: string) => ({
        transaction_id: transactionId,
        tag_id: tagId,
      }));

      const { error: tagError } = await sbAdmin
        .from('wallet_transaction_tags')
        .insert(tagInserts);

      if (tagError) {
        console.log(tagError);
        // Don't fail the entire transaction if tags fail
      }
    }
  }

  return NextResponse.json({ message: 'success' });
}

export async function deleteTransaction(
  req: Request,
  { params }: Params,
  options: DeleteTransactionOptions = {}
) {
  const paramsValidation = TransactionRouteParamsSchema.safeParse(await params);

  if (!paramsValidation.success) {
    return NextResponse.json(
      { message: 'Invalid transaction or workspace ID' },
      { status: 400 }
    );
  }
  const { transactionId, wsId } = paramsValidation.data;
  const access = await getFinanceRouteContext(req, wsId, options.authContext);

  if (access.response) {
    return access.response;
  }

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  const { withoutPermission } = permissions;

  if (withoutPermission('delete_transactions')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  // Verify transaction belongs to workspace
  const transaction = await verifyTransactionWorkspace(
    transactionId,
    normalizedWsId,
    sbAdmin
  );

  if (!transaction) {
    return NextResponse.json(
      { message: 'Transaction not found' },
      { status: 404 }
    );
  }

  const deniedWallet = await validateFinanceWalletWriteAccess(
    access.context,
    [transaction.wallet_id],
    'delete_transactions'
  );
  if (deniedWallet) return deniedWallet;

  // Check if transaction is confidential
  const { data: txData } = await sbAdmin
    .from('wallet_transactions')
    .select(
      'is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .eq('id', transactionId)
    .single();

  const isConfidential =
    txData?.is_amount_confidential ||
    txData?.is_description_confidential ||
    txData?.is_category_confidential;

  // If transaction is confidential, require permission to delete
  if (isConfidential && withoutPermission('delete_confidential_transactions')) {
    return NextResponse.json(
      {
        message: 'Insufficient permissions to delete confidential transactions',
      },
      { status: 403 }
    );
  }

  const { data: linkedTransaction } = await sbAdmin
    .from('wallet_transactions')
    .select('invoice_id')
    .eq('id', transactionId)
    .maybeSingle();

  let inventorySaleAuditPayload: {
    invoiceId: string;
    entityLabel: string;
    actorAuthUid: string | null;
    actorWorkspaceUserId: string | null;
  } | null = null;

  if (linkedTransaction?.invoice_id) {
    const [{ count: inventoryLineCount }, { data: invoice }] =
      await Promise.all([
        sbAdmin
          .from('finance_invoice_products')
          .select('invoice_id', { count: 'exact', head: true })
          .eq('invoice_id', linkedTransaction.invoice_id),
        sbAdmin
          .from('finance_invoices')
          .select('id, notice')
          .eq('id', linkedTransaction.invoice_id)
          .maybeSingle(),
      ]);

    if ((inventoryLineCount ?? 0) > 0 && invoice) {
      const authUserId = user.id;
      let workspaceUserId: string | null = null;

      if (authUserId) {
        const { data: linkedUser } = await sbAdmin
          .from('workspace_user_linked_users')
          .select('virtual_user_id')
          .eq('platform_user_id', authUserId)
          .eq('ws_id', normalizedWsId)
          .maybeSingle();
        workspaceUserId = linkedUser?.virtual_user_id ?? null;
      }

      inventorySaleAuditPayload = {
        invoiceId: invoice.id,
        entityLabel:
          typeof invoice.notice === 'string' && invoice.notice.trim().length > 0
            ? invoice.notice.trim()
            : invoice.id,
        actorAuthUid: authUserId,
        actorWorkspaceUserId: workspaceUserId,
      };
    }
  }

  if (options.onBeforeDeleteFiles) {
    try {
      await options.onBeforeDeleteFiles({
        request: req,
        transactionId,
        wsId: normalizedWsId,
      });
    } catch {
      return NextResponse.json(
        { message: 'Failed to delete transaction files' },
        { status: 500 }
      );
    }
  }

  const { error } = await sbAdmin
    .from('wallet_transactions')
    .delete()
    .eq('id', transactionId);

  if (error) {
    console.error('Error deleting transaction:', {
      transactionId,
      error: error.message,
    });
    return NextResponse.json(
      { message: 'Error deleting transaction' },
      { status: 500 }
    );
  }

  if (inventorySaleAuditPayload) {
    await sbAdmin
      .schema('private')
      .from('inventory_audit_logs')
      .insert([
        {
          ws_id: normalizedWsId,
          event_kind: 'updated',
          entity_kind: 'sale',
          entity_id: inventorySaleAuditPayload.invoiceId,
          entity_label: inventorySaleAuditPayload.entityLabel,
          summary: `Removed linked finance transaction for sale ${inventorySaleAuditPayload.entityLabel}`,
          changed_fields: ['transaction_id', 'transaction_missing'],
          before: {
            transaction_id: transactionId,
            transaction_missing: false,
          },
          after: {
            transaction_id: null,
            transaction_missing: true,
          },
          actor_auth_uid: inventorySaleAuditPayload.actorAuthUid,
          actor_workspace_user_id:
            inventorySaleAuditPayload.actorWorkspaceUserId,
          source: 'live',
        },
      ]);
  }

  return NextResponse.json({ message: 'success' });
}

export async function DELETE(
  req: Request,
  params: Params,
  authContext?: FinanceRouteAuthContext
) {
  return deleteTransaction(req, params, { authContext });
}
