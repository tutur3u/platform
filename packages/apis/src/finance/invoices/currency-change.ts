import {
  checkInvoiceLinkCurrency,
  checkPaymentCurrency,
  type InvoiceLink,
  type WalletMove,
} from '@tuturuuu/utils/finance/payment-currency';
import { NextResponse } from 'next/server';
import type { FinanceRouteContext } from '../request-access';

/**
 * An invoice stores its total without a currency, so its wallet decides what the
 * number means. Refuses a wallet in another currency: 10,400 đồng would become
 * 10,400 dollars. Saving with the same wallet always works. The caller has
 * checked that the new wallet belongs to the workspace.
 */
export async function refuseInvoiceCurrencyChange({
  currentWalletId,
  sbAdmin,
  walletId,
  wsId,
}: {
  currentWalletId: string | null;
  sbAdmin: FinanceRouteContext['sbAdmin'];
  walletId: string;
  wsId: string;
}): Promise<NextResponse | null> {
  if (!currentWalletId || walletId === currentWalletId) return null;

  const { data, error } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id, currency')
    .in('id', [currentWalletId, walletId])
    .eq('ws_id', wsId);
  if (error) {
    console.error('Failed to compare invoice wallets', error);
    return NextResponse.json(
      { message: 'Failed to validate invoice wallet' },
      { status: 500 }
    );
  }

  const currencies = data.map(({ currency }) => currency.trim().toUpperCase());
  if (currencies.length === 2 && currencies[0] === currencies[1]) return null;

  return NextResponse.json(
    {
      code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
      message: 'This invoice cannot move to a wallet in another currency',
    },
    { status: 409 }
  );
}

function paymentResponse(
  result: 'allowed' | 'refused' | 'failed'
): NextResponse | null {
  if (result === 'allowed') return null;
  if (result === 'failed')
    return NextResponse.json(
      { message: 'Failed to validate invoice payment' },
      { status: 500 }
    );
  return NextResponse.json(
    {
      code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
      message:
        'This payment belongs to an invoice, so it cannot be in a wallet in another currency',
    },
    { status: 409 }
  );
}

/** The same rule for an edit of the payment itself, or of a bulk of them. */
export async function refusePaymentCurrencyChange(
  sbAdmin: FinanceRouteContext['sbAdmin'],
  wsId: string,
  moves: WalletMove[]
): Promise<NextResponse | null> {
  return paymentResponse(await checkPaymentCurrency(sbAdmin, { moves, wsId }));
}

/** The same rule for transactions that become the payment of an invoice. */
export async function refuseInvoiceLinkCurrency(
  sbAdmin: FinanceRouteContext['sbAdmin'],
  wsId: string,
  links: InvoiceLink[]
): Promise<NextResponse | null> {
  return paymentResponse(
    await checkInvoiceLinkCurrency(sbAdmin, { links, wsId })
  );
}
