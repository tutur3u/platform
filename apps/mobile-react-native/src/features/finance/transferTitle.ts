import type { FinanceTransaction } from './types';

/** From one wallet to the other, on either side of the transfer. */
export function transferTitle(
  transaction: Pick<
    FinanceTransaction,
    'walletName' | 'destinationWalletName' | 'incoming'
  >,
  unnamed: string
): string {
  const other = transaction.destinationWalletName ?? unnamed;
  return transaction.incoming
    ? `${other} → ${transaction.walletName}`
    : `${transaction.walletName} → ${other}`;
}
