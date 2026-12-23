import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';
import { NextResponse } from 'next/server';

type Lookup = PromiseLike<{ data: unknown[] | null; error: unknown }>;

/**
 * When the database refuses to delete an invoice (23503), answers 409 with the
 * kind of record its payment is linked to. Each kind is checked only for people
 * who may see such records. Returns null when there is nothing to tell them.
 */
export async function paymentLinkResponse({
  invoiceId,
  permissions,
  sbAdmin,
  wsId,
}: {
  invoiceId: string;
  permissions: { withoutPermission: (permission: PermissionId) => boolean };
  sbAdmin: TypedSupabaseClient;
  wsId: string;
}) {
  const seesFinance = !permissions.withoutPermission('manage_finance');
  const seesSales = !permissions.withoutPermission('view_inventory_sales');
  if (!seesFinance && !seesSales) return null;

  const anyRow = async (lookups: Lookup[]) => {
    const results = await Promise.all(lookups);
    const failed = results.find(({ error }) => error);
    if (failed) throw failed.error;
    return results.some(({ data }) => data?.length);
  };
  const blocked = (kind: 'DEBT' | 'TRANSFER' | 'SALE', record: string) =>
    NextResponse.json(
      {
        code: `INVOICE_PAYMENT_HAS_${kind}`,
        message: `This invoice's payment is linked to ${record}. Ask support to review it before deleting the invoice.`,
      },
      { status: 409 }
    );

  try {
    const [invoice, payments] = await Promise.all([
      sbAdmin
        .from('finance_invoices')
        .select('transaction_id')
        .eq('id', invoiceId)
        .eq('ws_id', wsId)
        .maybeSingle(),
      sbAdmin
        .from('wallet_transactions')
        .select('id')
        .eq('invoice_id', invoiceId),
    ]);
    if (invoice.error || payments.error) throw invoice.error ?? payments.error;
    if (!invoice.data) return null;

    const ids = payments.data.map(({ id }) => id);
    if (invoice.data.transaction_id) ids.push(invoice.data.transaction_id);
    if (!ids.length) return null;

    const db = sbAdmin.schema('private');
    if (seesFinance) {
      const hasDebt = await anyRow([
        db
          .from('workspace_debt_loan_transactions')
          .select('id')
          .in('transaction_id', ids)
          .limit(1),
      ]);
      if (hasDebt) return blocked('DEBT', 'a debt or loan');

      const transfers = () =>
        sbAdmin.from('workspace_wallet_transfers').select('created_at');
      const hasTransfer = await anyRow([
        transfers().in('from_transaction_id', ids).limit(1),
        transfers().in('to_transaction_id', ids).limit(1),
      ]);
      if (hasTransfer) return blocked('TRANSFER', 'a transfer between wallets');
    }

    if (seesSales) {
      const hasSale = await anyRow([
        db
          .from('inventory_checkout_sessions')
          .select('id')
          .in('finance_transaction_id', ids)
          .limit(1),
        db
          .from('inventory_finance_entries')
          .select('id')
          .in('wallet_transaction_id', ids)
          .limit(1),
      ]);
      if (hasSale) return blocked('SALE', 'a sale in Inventory');
    }
  } catch (error) {
    // The delete is already refused; only the reason is missing.
    console.error('Failed to read what blocks an invoice delete', error);
  }
  return null;
}
