// Matches apps/mobile/lib/features/finance/utils/finance_report.dart, transaction_amount.dart, cubit/finance_state.dart, widgets/finance_transaction_row.dart

import {
  convertCurrencyToMinor,
  currencyFractionDigits,
  decimalStringToRational,
  minorToDecimalString,
  parseDecimalToMinorRounded,
} from './decimal';
import type { ExchangeRate, FinanceTransaction, FinanceWallet } from './types';

/**
 * Resolves a transaction's amount in `targetCurrency` as integer minor units:
 * uses raw amount when currencies match, `reportAmount` when `reportCurrency`
 * matches, otherwise converts using USD-pivoted `rates`.
 */
export function transactionAmountInMinor(
  transaction: FinanceTransaction,
  sourceCurrency: string,
  targetCurrency: string,
  rates: readonly ExchangeRate[]
): bigint | null {
  if (transaction.amount === null) return null;
  const source = sourceCurrency.trim().toUpperCase();
  const target = targetCurrency.trim().toUpperCase();
  const scale = currencyFractionDigits(target);
  if (source === target) {
    return parseDecimalToMinorRounded(transaction.amount, scale);
  }
  if (
    transaction.reportCurrency !== null &&
    transaction.reportCurrency.trim().toUpperCase() === target
  ) {
    return transaction.reportAmount === null
      ? null
      : parseDecimalToMinorRounded(transaction.reportAmount, scale);
  }
  return convertCurrencyToMinor(transaction.amount, source, target, rates);
}

export interface WorkspaceBalanceSummary {
  readonly currency: string;
  readonly totalBalance: string;
  readonly hiddenBalanceCount: number;
  readonly isTotalHidden: boolean;
  readonly hasCrossCurrencyWallets: boolean;
  readonly missingRateCount: number;
}

/** Totals wallet balances into `workspaceCurrency` using exact BigInt minor units. */
export function computeWorkspaceBalance(
  wallets: readonly FinanceWallet[],
  workspaceCurrency: string,
  rates: readonly ExchangeRate[]
): WorkspaceBalanceSummary {
  const target = workspaceCurrency.trim().toUpperCase();
  const hiddenBalanceCount = wallets.filter((w) => w.isBalanceHidden).length;
  const isTotalHidden =
    wallets.length > 0 && hiddenBalanceCount === wallets.length;

  if (target.length === 0) {
    return {
      currency: '',
      totalBalance: '0.00',
      hiddenBalanceCount,
      isTotalHidden,
      hasCrossCurrencyWallets: false,
      missingRateCount: 0,
    };
  }

  const scale = currencyFractionDigits(target);
  let totalMinor = 0n;
  let hasCrossCurrencyWallets = false;
  let missingRateCount = 0;

  for (const wallet of wallets) {
    const walletCurrency =
      (wallet.currency ?? target).trim().toUpperCase() || target;
    if (walletCurrency !== target) {
      hasCrossCurrencyWallets = true;
    }
    if (wallet.isBalanceHidden || wallet.balance === null) {
      continue;
    }
    if (walletCurrency === target) {
      const minor = parseDecimalToMinorRounded(wallet.balance, scale);
      if (minor !== null) totalMinor += minor;
    } else {
      const converted = convertCurrencyToMinor(
        wallet.balance,
        walletCurrency,
        target,
        rates
      );
      if (converted === null) {
        missingRateCount++;
      } else {
        totalMinor += converted;
      }
    }
  }

  return {
    currency: target,
    totalBalance: minorToDecimalString(totalMinor, scale),
    hiddenBalanceCount,
    isTotalHidden,
    hasCrossCurrencyWallets,
    missingRateCount,
  };
}

export interface CurrencyFlowTotal {
  readonly currency: string;
  readonly income: string;
  /** Total expense as a positive magnitude (>= 0). */
  readonly expense: string;
  readonly net: string;
  readonly transactionCount: number;
}

/**
 * Computes per-currency income, expense (positive magnitude), and signed net
 * from non-transfer rows without ever summing across currencies.
 */
export function computeTotalsByCurrency(
  transactions: readonly FinanceTransaction[],
  fallbackCurrency: string
): readonly CurrencyFlowTotal[] {
  const fallback = fallbackCurrency.trim().toUpperCase();
  const buckets = new Map<
    string,
    {
      income: bigint;
      expense: bigint;
      net: bigint;
      count: number;
      scale: number;
    }
  >();

  for (const tx of transactions) {
    if (tx.amount === null || tx.transfer !== null) continue;
    const currency = (tx.walletCurrency ?? fallback).trim().toUpperCase();
    if (currency.length === 0) continue;
    const scale = currencyFractionDigits(currency);
    const minor = parseDecimalToMinorRounded(tx.amount, scale);
    if (minor === null) continue;

    const current = buckets.get(currency) ?? {
      income: 0n,
      expense: 0n,
      net: 0n,
      count: 0,
      scale,
    };
    if (minor > 0n) {
      current.income += minor;
    } else if (minor < 0n) {
      current.expense += -minor;
    }
    current.net += minor;
    current.count += 1;
    buckets.set(currency, current);
  }

  return Array.from(buckets.entries()).map(([currency, acc]) => ({
    currency,
    income: minorToDecimalString(acc.income, acc.scale),
    expense: minorToDecimalString(acc.expense, acc.scale),
    net: minorToDecimalString(acc.net, acc.scale),
    transactionCount: acc.count,
  }));
}

export interface WalletFlowTotal {
  readonly walletId: string;
  readonly currency: string;
  readonly income: string;
  /** Total expense as a positive magnitude (>= 0). */
  readonly expense: string;
  readonly net: string;
  readonly transactionCount: number;
}

/** Computes income, expense, and net per wallet in each wallet's currency (excluding transfers). */
export function computeTotalsByWallet(
  transactions: readonly FinanceTransaction[],
  wallets: readonly FinanceWallet[],
  fallbackCurrency: string
): readonly WalletFlowTotal[] {
  const walletCurrencyById = new Map<string, string>();
  for (const wallet of wallets) {
    const code = (wallet.currency ?? fallbackCurrency).trim().toUpperCase();
    if (code.length > 0) walletCurrencyById.set(wallet.id, code);
  }

  const accByWallet = new Map<
    string,
    {
      currency: string;
      scale: number;
      income: bigint;
      expense: bigint;
      net: bigint;
      count: number;
    }
  >();

  for (const tx of transactions) {
    if (tx.walletId === null || tx.amount === null || tx.transfer !== null)
      continue;
    const currency = (
      tx.walletCurrency ??
      walletCurrencyById.get(tx.walletId) ??
      fallbackCurrency
    )
      .trim()
      .toUpperCase();
    if (currency.length === 0) continue;
    const scale = currencyFractionDigits(currency);
    const minor = parseDecimalToMinorRounded(tx.amount, scale);
    if (minor === null) continue;

    const acc = accByWallet.get(tx.walletId) ?? {
      currency,
      scale,
      income: 0n,
      expense: 0n,
      net: 0n,
      count: 0,
    };
    if (minor > 0n) acc.income += minor;
    else if (minor < 0n) acc.expense += -minor;
    acc.net += minor;
    acc.count += 1;
    accByWallet.set(tx.walletId, acc);
  }

  return Array.from(accByWallet.entries()).map(([walletId, acc]) => ({
    walletId,
    currency: acc.currency,
    income: minorToDecimalString(acc.income, acc.scale),
    expense: minorToDecimalString(acc.expense, acc.scale),
    net: minorToDecimalString(acc.net, acc.scale),
    transactionCount: acc.count,
  }));
}

export interface CategoryTotal {
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly currency: string;
  /** Category total as a positive magnitude (>= 0) for both income and expense lists. */
  readonly amount: string;
}

export interface CategoryTotalsResult {
  readonly income: readonly CategoryTotal[];
  /** Expense category totals; each `amount` is a positive magnitude (>= 0). */
  readonly expense: readonly CategoryTotal[];
  /** Number of cross-currency rows excluded because an exchange rate was missing. */
  readonly missingRateCount: number;
  /** Cross-currency rows excluded because an exchange rate was missing. */
  readonly missingRateTransactions: readonly FinanceTransaction[];
}

/**
 * Computes per-category totals (excluding transfers, null/zero amounts, and
 * `reportOptIn === false`) sorted descending by exact minor amount.
 * Cross-currency rows lacking an exchange rate are reported in `missingRateTransactions`
 * and `missingRateCount` rather than dropped silently.
 */
export function computeCategoryTotals(
  transactions: readonly FinanceTransaction[],
  targetCurrency: string,
  rates: readonly ExchangeRate[] = []
): CategoryTotalsResult {
  const target = targetCurrency.trim().toUpperCase();
  const scale = currencyFractionDigits(target);
  const incomeMap = new Map<
    string,
    { id: string | null; name: string | null; total: bigint }
  >();
  const expenseMap = new Map<
    string,
    { id: string | null; name: string | null; total: bigint }
  >();
  const missingRateTransactions: FinanceTransaction[] = [];

  for (const tx of transactions) {
    if (tx.transfer !== null || tx.reportOptIn === false || tx.amount === null)
      continue;
    const rawAmount = decimalStringToRational(tx.amount);
    if (rawAmount === null || rawAmount.num === 0n) continue;

    const source = (tx.walletCurrency ?? target).trim().toUpperCase();
    const minor = transactionAmountInMinor(tx, source, target, rates);
    if (minor === null) {
      if (source !== target) {
        missingRateTransactions.push(tx);
      }
      continue;
    }
    if (minor === 0n) continue;

    const map = minor > 0n ? incomeMap : expenseMap;
    const abs = minor > 0n ? minor : -minor;
    const key = `${tx.categoryId ?? ''}::${tx.categoryName ?? ''}`;
    const existing = map.get(key);
    if (existing !== undefined) {
      existing.total += abs;
    } else {
      map.set(key, { id: tx.categoryId, name: tx.categoryName, total: abs });
    }
  }

  const sortAndFormat = (
    map: Map<string, { id: string | null; name: string | null; total: bigint }>
  ): CategoryTotal[] =>
    Array.from(map.values())
      .sort((a, b) => (b.total > a.total ? 1 : b.total < a.total ? -1 : 0))
      .map((entry) => ({
        categoryId: entry.id,
        categoryName: entry.name,
        currency: target,
        amount: minorToDecimalString(entry.total, scale),
      }));

  return {
    income: sortAndFormat(incomeMap),
    expense: sortAndFormat(expenseMap),
    missingRateCount: missingRateTransactions.length,
    missingRateTransactions,
  };
}

export {
  computePeriodBuckets,
  getFinancePeriod,
  groupTransactionsByPeriod,
  periodBucketCount,
  periodBucketOf,
  shiftFinancePeriod,
  type PeriodBucketTotals,
  type TransactionPeriodGroup,
} from './periods';
