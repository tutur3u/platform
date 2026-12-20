import {
  deleteTransactions,
  TRANSACTIONS_CHANGED_MESSAGE,
} from '@tuturuuu/utils/finance/delete-transactions';
import {
  checkPaymentInvoices,
  findPaymentInvoiceId,
  paymentDeleteFailure,
} from '@tuturuuu/utils/finance/safe-delete';
import {
  hasTransferChain,
  linkedTransactionIds,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import { NextResponse } from 'next/server';
import { guardLinkedInstrumentTransactions } from '../../instruments/linked-transaction-guard';
import { getFinanceRouteContext } from '../../request-access';
import { TRANSFER_CHAIN_MESSAGES } from '../../transfers/linked-transaction-access';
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

  const links = await loadTransferLinks(sbAdmin, [transactionId]);
  if (!links) return message('Error checking transfer link', 500);
  // A row in two transfers would take rows of a third wallet with it.
  if (hasTransferChain(links))
    return message(TRANSFER_CHAIN_MESSAGES.delete, 409);
  const linkedIds = linkedTransactionIds(links, [transactionId]);

  const walletIds = [transaction.wallet_id];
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
    walletIds.push(linked.wallet_id);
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

  const conflict = await guardLinkedInstrumentTransactions(
    sbAdmin,
    normalizedWsId,
    transactionIds
  );
  if (conflict) return conflict;

  const result = await deleteTransactions(sbAdmin, {
    allowConfidential: !withoutPermission('delete_confidential_transactions'),
    transactionIds,
    walletIds,
    wsId: normalizedWsId,
  });
  if (result.status === 'changed')
    return message(TRANSACTIONS_CHANGED_MESSAGE, 409);
  if (result.status === 'failed') {
    // A refusal's details hold the invoice id, so they stay in the log.
    console.error('Error deleting transaction:', {
      transactionId,
      details: result.error.details,
      error: result.error.message,
    });
    const { status, ...body } = paymentDeleteFailure(result.error);
    return NextResponse.json(body, { status });
  }

  // The files go last: removing them can take seconds, the database can still
  // refuse the delete, and a file that stays behind does not bring the
  // transaction back.
  for (const id of options.onDeleteFiles ? transactionIds : []) {
    try {
      await options.onDeleteFiles?.({
        request: req,
        transactionId: id,
        wsId: normalizedWsId,
      });
    } catch (error) {
      console.error('Files of a deleted transaction were not removed:', {
        transactionId: id,
        wsId: normalizedWsId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return NextResponse.json({ message: 'success' });
}
