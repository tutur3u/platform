import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import {
  checkPaymentInvoices,
  findPaymentInvoiceId,
  paymentDeleteFailure,
} from '@tuturuuu/utils/finance/safe-delete';
import { NextResponse } from 'next/server';
import { getFinanceRouteContext } from '../../request-access';
import { validateFinanceWalletWriteAccess } from '../../workspace-references';
import {
  type DeleteTransactionOptions,
  type Params,
  TransactionRouteParamsSchema,
  verifyTransactionWorkspace,
} from './transaction-validation';

const message = (text: string, status: number) =>
  NextResponse.json({ message: text }, { status });

/**
 * The other side of a transfer, or `[]` for an ordinary transaction. Returns
 * null when the links cannot be read, so callers never delete one side blind.
 */
async function loadLinkedTransactionIds(
  sbAdmin: TypedSupabaseClient,
  transactionId: string
): Promise<string[] | null> {
  const { data, error } = await sbAdmin
    .from('workspace_wallet_transfers')
    .select('from_transaction_id, to_transaction_id')
    .or(
      `from_transaction_id.eq.${transactionId},to_transaction_id.eq.${transactionId}`
    );
  if (error || !data) return null;
  const linked = new Set(
    data.flatMap((link) => [link.from_transaction_id, link.to_transaction_id])
  );
  linked.delete(transactionId);
  return [...linked];
}

/**
 * Deletes a transaction. A transfer is one record shown in two wallets, and the
 * database removes both rows as soon as either goes, so the caller needs delete
 * access to both wallets before anything is removed.
 */
export async function deleteTransaction(
  req: Request,
  { params }: Params,
  options: DeleteTransactionOptions = {}
) {
  const paramsValidation = TransactionRouteParamsSchema.safeParse(await params);
  if (!paramsValidation.success)
    return message('Invalid transaction or workspace ID', 400);

  const { transactionId, wsId } = paramsValidation.data;
  const access = await getFinanceRouteContext(req, wsId, options.authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin } = access.context;
  const { withoutPermission } = permissions;
  if (withoutPermission('delete_transactions'))
    return message('Insufficient permissions', 403);

  const transaction = await verifyTransactionWorkspace(
    transactionId,
    normalizedWsId,
    sbAdmin
  );
  if (!transaction) return message('Transaction not found', 404);

  const deniedWallet = await validateFinanceWalletWriteAccess(
    access.context,
    [transaction.wallet_id],
    'delete_transactions'
  );
  if (deniedWallet) return deniedWallet;

  const linkedIds = await loadLinkedTransactionIds(sbAdmin, transactionId);
  if (!linkedIds) return message('Error checking transfer link', 500);

  for (const linkedId of linkedIds) {
    const linked = await verifyTransactionWorkspace(
      linkedId,
      normalizedWsId,
      sbAdmin
    );
    const deniedLinkedWallet =
      !linked ||
      (await validateFinanceWalletWriteAccess(
        access.context,
        [linked.wallet_id],
        'delete_transactions'
      ));
    if (deniedLinkedWallet)
      return message(
        'You need access to both wallets to delete this transfer',
        403
      );
  }

  const transactionIds = [transactionId, ...linkedIds];
  const { data: rows, error: rowsError } = await sbAdmin
    .from('wallet_transactions')
    .select(
      'id, is_amount_confidential, is_description_confidential, is_category_confidential'
    )
    .in('id', transactionIds);
  if (rowsError || rows?.length !== transactionIds.length)
    return message('Error loading transaction', 500);

  const isConfidential = rows.some(
    (row) =>
      row.is_amount_confidential ||
      row.is_description_confidential ||
      row.is_category_confidential
  );
  if (isConfidential && withoutPermission('delete_confidential_transactions'))
    return message(
      'Insufficient permissions to delete confidential transactions',
      403
    );

  const invoiceFailure = await checkPaymentInvoices(sbAdmin, transactionIds);
  if (invoiceFailure) {
    const { status, ...body } = invoiceFailure;
    const invoiceId =
      body.code === 'PAYMENT_HAS_INVOICE' && !withoutPermission('view_invoices')
        ? await findPaymentInvoiceId(sbAdmin, normalizedWsId, transactionId)
        : null;
    return NextResponse.json(invoiceId ? { ...body, invoiceId } : body, {
      status,
    });
  }

  // One statement, so either every side goes or none does.
  const { error } = await sbAdmin
    .from('wallet_transactions')
    .delete()
    .in('id', transactionIds);
  if (error) {
    // A refusal's details hold the invoice id, so they stay in the log.
    console.error('Error deleting transaction:', {
      transactionId,
      details: error.details,
      error: error.message,
    });
    const { status, ...body } = paymentDeleteFailure(error);
    return NextResponse.json(body, { status });
  }

  // The files go last: the database can still refuse the delete, and a file
  // that stays behind does not bring the transaction back.
  for (const id of options.onDeleteFiles ? transactionIds : []) {
    try {
      await options.onDeleteFiles?.({
        request: req,
        transactionId: id,
        wsId: normalizedWsId,
      });
    } catch (fileError) {
      console.error('Files of a deleted transaction were not removed:', {
        transactionId: id,
        wsId: normalizedWsId,
        error:
          fileError instanceof Error ? fileError.message : String(fileError),
      });
    }
  }

  return NextResponse.json({ message: 'success' });
}
