import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { NextResponse } from 'next/server';
import { validateInvoiceWallet } from '../invoice-wallet';

const normalize = (currency: string) => currency.trim().toUpperCase();

/**
 * An invoice stores its total without a currency, so its wallet decides what the
 * number means. Refuses a wallet in another currency: 10,400 đồng would become
 * 10,400 dollars. Saving with the same wallet always works.
 */
export async function refuseInvoiceCurrencyChange({
  currency,
  currentWalletId,
  sbAdmin,
  walletId,
  wsId,
}: {
  currency: string;
  currentWalletId: string;
  sbAdmin: FinanceRouteContext['sbAdmin'];
  walletId: string;
  wsId: string;
}) {
  if (walletId === currentWalletId) return null;

  const current = await validateInvoiceWallet({
    sbAdmin,
    walletId: currentWalletId,
    wsId,
  });
  if (!current.ok && current.status === 500)
    return NextResponse.json({ message: current.message }, { status: 500 });
  if (current.ok && normalize(current.currency) === normalize(currency))
    return null;

  return NextResponse.json(
    {
      code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
      message: 'This invoice cannot move to a wallet in another currency',
    },
    { status: 409 }
  );
}
