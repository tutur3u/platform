import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type WalletMove = {
  currentWalletId: string;
  transactionId: string;
  walletId: string;
};

/** An invoice that a transaction in this wallet becomes the payment of. */
export type InvoiceLink = {
  invoiceId: string;
  walletId: string;
};

type Check = 'allowed' | 'refused' | 'failed';

const ROWS_PER_REQUEST = 100;

async function loadCurrencies(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  walletIds: string[]
): Promise<Map<string, string> | null> {
  const { data, error } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id, currency')
    .in('id', [...new Set(walletIds)])
    .eq('ws_id', wsId);
  if (error) return null;
  return new Map(
    data.map(({ currency, id }) => [id, currency.trim().toUpperCase()])
  );
}

/** The wallets of the invoices that each of these transactions pays. */
async function loadInvoiceWallets(
  sbAdmin: TypedSupabaseClient,
  transactionIds: string[]
): Promise<Map<string, string[]> | null> {
  const wallets = new Map<string, string[]>();
  const add = (transactionId: string, walletIds: string[]) =>
    wallets.set(transactionId, [
      ...(wallets.get(transactionId) ?? []),
      ...walletIds,
    ]);

  for (
    let start = 0;
    start < transactionIds.length;
    start += ROWS_PER_REQUEST
  ) {
    const ids = transactionIds.slice(start, start + ROWS_PER_REQUEST);
    const [rows, invoices] = await Promise.all([
      sbAdmin
        .from('wallet_transactions')
        .select('id, invoice_id')
        .in('id', ids),
      sbAdmin
        .from('finance_invoices')
        .select('transaction_id, wallet_id')
        .in('transaction_id', ids),
    ]);
    if (rows.error || invoices.error) return null;
    for (const { transaction_id, wallet_id } of invoices.data)
      if (transaction_id) add(transaction_id, [wallet_id]);

    // A payment can also name its invoice without the invoice naming it.
    const naming = rows.data.flatMap(({ id, invoice_id }) =>
      invoice_id ? [{ id, invoice_id }] : []
    );
    if (naming.length === 0) continue;
    const named = await sbAdmin
      .from('finance_invoices')
      .select('id, wallet_id')
      .in('id', [...new Set(naming.map((row) => row.invoice_id))]);
    if (named.error) return null;
    for (const row of naming)
      add(
        row.id,
        named.data
          .filter((invoice) => invoice.id === row.invoice_id)
          .map((invoice) => invoice.wallet_id)
      );
  }
  return wallets;
}

/**
 * An invoice stores its total without a currency, and its payment holds the
 * same number. A wallet in another currency would turn 10,400 đồng into 10,400
 * dollars, so a payment stays within its currency. It may always move to the
 * currency of its invoice's own wallet, which repairs one that is elsewhere.
 * Transactions without an invoice may move freely. The caller has checked that
 * the wallets belong to the workspace.
 */
export async function checkPaymentCurrency(
  sbAdmin: TypedSupabaseClient,
  { moves, wsId }: { moves: WalletMove[]; wsId: string }
): Promise<Check> {
  const moved = moves.filter((move) => move.walletId !== move.currentWalletId);
  if (moved.length === 0) return 'allowed';

  const invoiceWallets = await loadInvoiceWallets(
    sbAdmin,
    moved.map((move) => move.transactionId)
  );
  if (!invoiceWallets) return 'failed';

  const paid = moved.filter((move) => invoiceWallets.has(move.transactionId));
  if (paid.length === 0) return 'allowed';

  const sameValue = (move: WalletMove) => [
    move.currentWalletId,
    ...(invoiceWallets.get(move.transactionId) ?? []),
  ];
  const currencies = await loadCurrencies(
    sbAdmin,
    wsId,
    paid.flatMap((move) => [move.walletId, ...sameValue(move)])
  );
  if (!currencies) return 'failed';

  const staysInCurrency = paid.every((move) => {
    const currency = currencies.get(move.walletId);
    return (
      currency !== undefined &&
      sameValue(move).some((id) => currencies.get(id) === currency)
    );
  });
  return staysInCurrency ? 'allowed' : 'refused';
}

/** The same rule for a transaction that becomes the payment of an invoice. */
export async function checkInvoiceLinkCurrency(
  sbAdmin: TypedSupabaseClient,
  { links, wsId }: { links: InvoiceLink[]; wsId: string }
): Promise<Check> {
  if (links.length === 0) return 'allowed';

  const walletOf = new Map<string, string>();
  const invoiceIds = [...new Set(links.map((link) => link.invoiceId))];
  for (let start = 0; start < invoiceIds.length; start += ROWS_PER_REQUEST) {
    const { data, error } = await sbAdmin
      .from('finance_invoices')
      .select('id, wallet_id')
      .in('id', invoiceIds.slice(start, start + ROWS_PER_REQUEST))
      .eq('ws_id', wsId);
    if (error) return 'failed';
    for (const invoice of data) walletOf.set(invoice.id, invoice.wallet_id);
  }

  const currencies = await loadCurrencies(sbAdmin, wsId, [
    ...walletOf.values(),
    ...links.map((link) => link.walletId),
  ]);
  if (!currencies) return 'failed';

  const matches = links.every((link) => {
    const currency = currencies.get(link.walletId);
    return (
      currency !== undefined &&
      currency === currencies.get(walletOf.get(link.invoiceId) ?? '')
    );
  });
  return matches ? 'allowed' : 'refused';
}
