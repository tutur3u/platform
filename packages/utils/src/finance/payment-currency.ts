import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type WalletMove = {
  currentWalletId: string;
  transactionId: string;
  walletId: string;
};

const ROWS_PER_REQUEST = 100;

/**
 * An invoice stores its total without a currency, and its payment holds the
 * same number. A wallet in another currency would turn 10,400 đồng into 10,400
 * dollars, so a payment stays within its currency. Transactions without an
 * invoice may move freely. The caller has checked that the wallets belong to
 * the workspace.
 */
export async function checkPaymentCurrency(
  sbAdmin: TypedSupabaseClient,
  { moves, wsId }: { moves: WalletMove[]; wsId: string }
): Promise<'allowed' | 'refused' | 'failed'> {
  const moved = moves.filter((move) => move.walletId !== move.currentWalletId);
  if (moved.length === 0) return 'allowed';

  const payments = new Set<string>();
  for (let start = 0; start < moved.length; start += ROWS_PER_REQUEST) {
    const ids = moved
      .slice(start, start + ROWS_PER_REQUEST)
      .map((move) => move.transactionId);
    const [rows, invoices] = await Promise.all([
      sbAdmin
        .from('wallet_transactions')
        .select('id, invoice_id')
        .in('id', ids),
      sbAdmin
        .from('finance_invoices')
        .select('transaction_id')
        .in('transaction_id', ids),
    ]);
    if (rows.error || invoices.error) return 'failed';
    for (const row of rows.data) if (row.invoice_id) payments.add(row.id);
    for (const { transaction_id } of invoices.data)
      if (transaction_id) payments.add(transaction_id);
  }

  const paid = moved.filter((move) => payments.has(move.transactionId));
  if (paid.length === 0) return 'allowed';

  const walletIds = [
    ...new Set(paid.flatMap((move) => [move.currentWalletId, move.walletId])),
  ];
  const { data: wallets, error } = await sbAdmin
    .schema('private')
    .from('workspace_wallets')
    .select('id, currency')
    .in('id', walletIds)
    .eq('ws_id', wsId);
  if (error) return 'failed';

  const currencies = new Map(
    wallets.map(({ currency, id }) => [id, currency.trim().toUpperCase()])
  );
  const staysInCurrency = paid.every((move) => {
    const currency = currencies.get(move.currentWalletId);
    return currency !== undefined && currency === currencies.get(move.walletId);
  });
  return staysInCurrency ? 'allowed' : 'refused';
}
