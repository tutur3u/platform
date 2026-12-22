import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import {
  exactInvoiceTotal,
  invoiceRoundingChoices,
} from '@tuturuuu/utils/finance/invoice-rounding';
import { NextResponse } from 'next/server';
import { validateInvoiceWallet } from '../invoice-wallet';

/**
 * A rounded total belongs to the currency it was rounded in. Refuses to move
 * a rounded invoice to a wallet in another currency that does not allow the
 * rounding. Saving with the same wallet, or one in the same currency, always
 * works, whatever rounding the invoice already has.
 */
export async function validateRoundedInvoiceMove({
  currency,
  invoice,
  sbAdmin,
  walletId,
  wsId,
}: {
  currency: string | null;
  invoice: {
    price: number;
    total_diff: number;
    wallet_id: string | null;
  };
  sbAdmin: FinanceRouteContext['sbAdmin'];
  walletId: string;
  wsId: string;
}) {
  if (walletId === invoice.wallet_id) return null;
  const rounding = Number(invoice.total_diff);
  if (!rounding || exactInvoiceTotal(rounding, currency) === 0) return null;
  if (invoiceRoundingChoices(Number(invoice.price), currency)) return null;

  if (invoice.wallet_id) {
    const current = await validateInvoiceWallet({
      sbAdmin,
      walletId: invoice.wallet_id,
      wsId,
    });
    if (!current.ok && current.status === 500)
      return NextResponse.json({ message: current.message }, { status: 500 });
    if (current.ok && current.currency && current.currency === currency)
      return null;
  }

  return NextResponse.json(
    {
      code: 'INVOICE_ROUNDING_NOT_ALLOWED',
      message: 'This rounded invoice cannot move to a wallet in this currency',
    },
    { status: 409 }
  );
}
