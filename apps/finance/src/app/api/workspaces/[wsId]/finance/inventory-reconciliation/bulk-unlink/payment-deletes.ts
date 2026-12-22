import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { validateLinkedTransactionAccess } from '@tuturuuu/apis/finance/transfers/linked-transaction-access';
import {
  deleteCheckedTransactions,
  TRANSACTIONS_CHANGED_MESSAGE,
} from '@tuturuuu/utils/finance/delete-transactions';
import {
  linkedTransactionIds,
  loadTransferLinks,
} from '@tuturuuu/utils/finance/transfer-links';
import { NextResponse } from 'next/server';

const PAYMENT_HAS_INVOICE_MESSAGE =
  'This payment belongs to an invoice, so it cannot be unlinked';

const message = (text: string, status: number) =>
  NextResponse.json({ message: text }, { status });

/**
 * Unlinking an entry deletes its payment. Checks every payment before the first
 * one goes, then deletes them together. Returns the response to send when
 * nothing may be unlinked. The caller has checked `manage_finance`, which covers
 * every wallet of the workspace.
 */
export async function deleteEntryPayments(
  context: FinanceRouteContext,
  paymentIds: string[]
): Promise<NextResponse | null> {
  if (paymentIds.length === 0) return null;
  const { normalizedWsId, permissions, sbAdmin } = context;

  const links = await loadTransferLinks(sbAdmin, paymentIds);
  if (!links) return message('Error checking transfer link', 500);
  const denied = await validateLinkedTransactionAccess(
    context,
    paymentIds,
    'delete'
  );
  if (denied) return denied;

  const transactionIds = [
    ...paymentIds,
    ...linkedTransactionIds(links, paymentIds),
  ];
  const [payments, invoices] = await Promise.all([
    sbAdmin
      .from('wallet_transactions')
      .select(
        'wallet_id, is_amount_confidential, is_description_confidential, is_category_confidential'
      )
      .in('id', transactionIds),
    sbAdmin
      .from('finance_invoices')
      .select('id')
      .in('transaction_id', transactionIds)
      .limit(1),
  ]);
  if (payments.error) throw payments.error;
  if (invoices.error) throw invoices.error;
  if (invoices.data.length > 0)
    return message(PAYMENT_HAS_INVOICE_MESSAGE, 409);

  const isConfidential = payments.data.some(
    (payment) =>
      payment.is_amount_confidential ||
      payment.is_description_confidential ||
      payment.is_category_confidential
  );
  if (
    isConfidential &&
    permissions.withoutPermission('delete_confidential_transactions')
  )
    return message(
      'Insufficient permissions to delete confidential transactions',
      403
    );

  // Without the database function, unlinking the entries deletes the payments.
  const result = await deleteCheckedTransactions(sbAdmin, {
    allowConfidential: isConfidential,
    transactionIds,
    walletIds: payments.data.map((payment) => payment.wallet_id),
    wsId: normalizedWsId,
  });
  if (result?.status === 'changed')
    return message(TRANSACTIONS_CHANGED_MESSAGE, 409);
  if (result?.status === 'failed') {
    if (result.error.message === 'PAYMENT_HAS_INVOICE')
      return message(PAYMENT_HAS_INVOICE_MESSAGE, 409);
    throw result.error;
  }
  return null;
}
