import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import type { ExchangeRate } from '@tuturuuu/utils/exchange-rates';
import { convertCurrency } from '@tuturuuu/utils/exchange-rates';

/** Moving money between wallets is neither income nor spending. */
export function isWalletTransfer(transaction: Transaction) {
  return Boolean(transaction.transfer?.linked_transaction_id);
}

function isForeign(transaction: Transaction, currency: string | undefined) {
  const walletCurrency = transaction.wallet_currency;
  return (
    !!walletCurrency &&
    !!currency &&
    walletCurrency.toUpperCase() !== currency.toUpperCase()
  );
}

/** The currency the server converts these rows into, when it names one. */
export function rowsReportCurrency(transactions: Transaction[]) {
  return transactions
    .find((transaction) => transaction.report_currency)
    ?.report_currency?.toUpperCase();
}

/**
 * The amount in this currency. The server converts at the rate of the day of
 * the transaction; any other currency uses the latest rate. Null when the
 * amount is hidden or has no rate: adding it as it is would be wrong.
 */
export function transactionAmountIn(
  transaction: Transaction,
  currency: string | undefined,
  exchangeRates: ExchangeRate[]
): { amount: number | null; isConverted: boolean } {
  const amount = transaction.amount ?? null;
  if (amount === null || !isForeign(transaction, currency)) {
    return { amount, isConverted: false };
  }

  return {
    amount:
      transaction.report_currency?.toUpperCase() === currency!.toUpperCase()
        ? (transaction.report_amount ?? null)
        : convertCurrency(
            amount,
            transaction.wallet_currency!,
            currency!,
            exchangeRates
          ),
    isConverted: true,
  };
}

/**
 * The currency of totals the server added up. A server that does not name it
 * adds raw amounts, so such totals only have a currency when every row shares
 * the one on screen. Undefined means they cannot be shown.
 */
export function serverTotalsCurrency(
  totals: { currency?: string } | null | undefined,
  transactions: Transaction[],
  currency: string | undefined
): string | undefined {
  if (!totals) return undefined;
  if (totals.currency) return totals.currency.toUpperCase();
  if (transactions.some((transaction) => isForeign(transaction, currency))) {
    return undefined;
  }
  return (currency ?? 'USD').toUpperCase();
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

    const { amount, isConverted } = transactionAmountIn(
      transaction,
      currency,
      exchangeRates
    );
    if (isConverted) isEstimated = true;
    if (amount === null) {
      if (transaction.is_amount_confidential) isEstimated = true;
      continue;
    }

    if (amount > 0) totalIncome += amount;
    else totalExpense += amount;
  }

  return {
    totalIncome,
    totalExpense,
    netTotal: totalIncome + totalExpense,
    hasRedactedAmounts: isEstimated,
  };
}
