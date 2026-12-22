import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import type { ExchangeRate } from '@tuturuuu/utils/exchange-rates';
import { convertCurrency } from '@tuturuuu/utils/exchange-rates';

/** Moving money between wallets is neither income nor spending. */
export function isWalletTransfer(transaction: Transaction) {
  return Boolean(transaction.transfer?.linked_transaction_id);
}

/**
 * Income and spending of these transactions in one currency. An amount that is
 * hidden or has no exchange rate is left out, and makes the totals an estimate,
 * as does any converted amount.
 */
export function sumTransactionFlows(
  transactions: Transaction[],
  currency: string | undefined,
  exchangeRates: ExchangeRate[]
) {
  let totalIncome = 0;
  let totalExpense = 0;
  let isEstimated = false;

  for (const transaction of transactions) {
    if (isWalletTransfer(transaction)) continue;

    const { amount, wallet_currency: walletCurrency } = transaction;
    if (amount === null || amount === undefined) {
      if (transaction.is_amount_confidential) isEstimated = true;
      continue;
    }

    const isForeign =
      !!walletCurrency &&
      !!currency &&
      walletCurrency.toUpperCase() !== currency.toUpperCase();
    const value = isForeign
      ? convertCurrency(amount, walletCurrency, currency, exchangeRates)
      : amount;
    if (isForeign) isEstimated = true;
    if (value === null) continue;

    if (value > 0) totalIncome += value;
    else totalExpense += value;
  }

  return {
    totalIncome,
    totalExpense,
    netTotal: totalIncome + totalExpense,
    hasRedactedAmounts: isEstimated,
  };
}
