// Matches apps/mobile/lib/data/models/finance/budget.dart, features/finance/utils/budget_pace.dart, cubit/budgets_cubit.dart, view/budgets_page.dart

import {
  calendarDayDiff,
  compareCalendarDates,
  daysInMonth,
  getZonedParts,
  type CalendarDate,
} from '../shared/zonedTime';
import {
  currencyFractionDigits,
  decimalStringToRational,
  minorToDecimalString,
  parseDecimalToMinorRounded,
  rationalToMinorRounded,
} from './decimal';
import type {
  FinanceBudget,
  FinanceBudgetHealth,
  FinanceWallet,
} from './types';

export const DEFAULT_BUDGET_ALERT_THRESHOLD = 80;

export function getBudgetPeriodStart(
  budget: FinanceBudget,
  now: Date,
  timeZone: string
): CalendarDate {
  const today = getZonedParts(now, timeZone);
  switch (budget.period) {
    case 'monthly':
      return { year: today.year, month: today.month, day: 1 };
    case 'yearly':
      return { year: today.year, month: 1, day: 1 };
    case 'custom':
      return budget.startDate;
    default: {
      const exhaustive: never = budget.period;
      return exhaustive;
    }
  }
}

export function getBudgetPeriodEnd(
  budget: FinanceBudget,
  now: Date,
  timeZone: string
): CalendarDate {
  const today = getZonedParts(now, timeZone);
  switch (budget.period) {
    case 'monthly':
      return {
        year: today.year,
        month: today.month,
        day: daysInMonth(today.year, today.month),
      };
    case 'yearly':
      return { year: today.year, month: 12, day: 31 };
    case 'custom':
      return (
        budget.endDate ?? {
          year: today.year,
          month: today.month,
          day: daysInMonth(today.year, today.month),
        }
      );
    default: {
      const exhaustive: never = budget.period;
      return exhaustive;
    }
  }
}

/** Days from `now` through `endDate` inclusive; 0 once `endDate` has passed. */
export function daysLeftUntil(
  endDate: CalendarDate,
  now: Date,
  timeZone: string
): number {
  const parts = getZonedParts(now, timeZone);
  const today: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
  const days = calendarDayDiff(endDate, today) + 1;
  return days < 0 ? 0 : days;
}

export interface BudgetProgress {
  readonly currency: string;
  readonly effectiveThreshold: number;
  readonly remaining: string;
  /** Exact ratio in [0, +inf); 0 when limit <= 0 and spent <= 0, 1 when limit <= 0 and spent > 0. */
  readonly progress: number;
  readonly health: FinanceBudgetHealth;
  readonly periodStart: CalendarDate;
  readonly periodEnd: CalendarDate;
  readonly daysLeft: number;
  /** Spendable amount per remaining day, or null when nothing remains or period ended. */
  readonly perDayRemaining: string | null;
}

/** Computes exact budget progress, health, days remaining, and daily pace. */
export function computeBudgetProgress(
  budget: FinanceBudget,
  fallbackCurrency: string,
  now: Date,
  timeZone: string
): BudgetProgress {
  const currency = (budget.currency ?? fallbackCurrency).trim().toUpperCase();
  const scale = currencyFractionDigits(currency);
  const amountMinor = parseDecimalToMinorRounded(budget.amount, scale) ?? 0n;
  const spentMinor = parseDecimalToMinorRounded(budget.spent, scale) ?? 0n;
  const remainingMinor = amountMinor - spentMinor;
  const effectiveThreshold =
    budget.alertThreshold ?? DEFAULT_BUDGET_ALERT_THRESHOLD;

  const progress =
    amountMinor <= 0n
      ? spentMinor > 0n
        ? 1
        : 0
      : Number(spentMinor) / Number(amountMinor);

  let health: FinanceBudgetHealth;
  if (spentMinor > amountMinor) {
    health = 'over';
  } else if (amountMinor <= 0n) {
    const pct = spentMinor > 0n ? 100 : 0;
    health = pct >= effectiveThreshold ? 'nearLimit' : 'onTrack';
  } else {
    // Exact rational comparison: (spent / amount) * 100 >= effectiveThreshold
    const thresholdRat = decimalStringToRational(
      String(effectiveThreshold)
    ) ?? { num: 80n, den: 1n };
    const lhs = spentMinor * 100n * thresholdRat.den;
    const rhs = amountMinor * thresholdRat.num;
    health = lhs >= rhs ? 'nearLimit' : 'onTrack';
  }

  const periodStart = getBudgetPeriodStart(budget, now, timeZone);
  const periodEnd = getBudgetPeriodEnd(budget, now, timeZone);
  const daysLeft = daysLeftUntil(periodEnd, now, timeZone);

  let perDayRemaining: string | null = null;
  if (daysLeft > 0 && remainingMinor > 0n) {
    const perDayMinor = rationalToMinorRounded(
      { num: remainingMinor, den: BigInt(daysLeft) * 1n },
      0
    );
    perDayRemaining = minorToDecimalString(perDayMinor, scale);
  }

  return {
    currency,
    effectiveThreshold,
    remaining: minorToDecimalString(remainingMinor, scale),
    progress,
    health,
    periodStart,
    periodEnd,
    daysLeft,
    perDayRemaining,
  };
}

/** Resolves the default display/creation currency for budgets state. */
export function resolveBudgetsCurrency(input: {
  readonly statsCurrency: string | null;
  readonly budgets: readonly FinanceBudget[];
  readonly workspaceCurrency: string;
}): string {
  const firstBudgetCurrency =
    input.budgets.find(
      (b) => b.currency !== null && b.currency.trim().length > 0
    )?.currency ?? null;
  return (input.statsCurrency ?? firstBudgetCurrency ?? input.workspaceCurrency)
    .trim()
    .toUpperCase();
}

/** Selects active monthly budgets eligible for the monthly summary cards. */
export function selectActiveMonthlyBudgets(
  budgets: readonly FinanceBudget[],
  wallets: readonly FinanceWallet[],
  resolvedCurrency: string,
  now: Date,
  timeZone: string
): FinanceBudget[] {
  const parts = getZonedParts(now, timeZone);
  const today: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
  const currency = resolvedCurrency.trim().toUpperCase();

  const sameCurrencyWalletIds = new Set<string>();
  for (const wallet of wallets) {
    if ((wallet.currency ?? '').trim().toUpperCase() === currency) {
      sameCurrencyWalletIds.add(wallet.id);
    }
  }
  const workspaceSpendMatchesCurrency =
    wallets.length > 0 && sameCurrencyWalletIds.size === wallets.length;

  return budgets.filter((budget) => {
    const matchesCurrency =
      budget.currency !== null ||
      (currency.length > 0 &&
        (budget.walletId === null
          ? workspaceSpendMatchesCurrency
          : sameCurrencyWalletIds.has(budget.walletId)));
    if (!matchesCurrency || budget.period !== 'monthly') return false;
    if (compareCalendarDates(budget.startDate, today) > 0) return false;
    if (
      budget.endDate !== null &&
      compareCalendarDates(budget.endDate, today) < 0
    ) {
      return false;
    }
    return true;
  });
}

export interface MonthlyBudgetCurrencySummary {
  readonly currency: string;
  readonly spent: string;
  readonly limit: string;
  readonly remaining: string;
  readonly incomplete: boolean;
  readonly budgetCount: number;
}

/**
 * Groups active monthly budgets by currency and totals each group with exact
 * BigInt minor units. Never sums limits or spend across different currencies.
 */
export function summarizeMonthlyBudgetsByCurrency(
  budgets: readonly FinanceBudget[],
  wallets: readonly FinanceWallet[],
  resolvedCurrency: string,
  now: Date,
  timeZone: string
): readonly MonthlyBudgetCurrencySummary[] {
  const active = selectActiveMonthlyBudgets(
    budgets,
    wallets,
    resolvedCurrency,
    now,
    timeZone
  );
  const fallback = resolvedCurrency.trim().toUpperCase();
  const byCurrency = new Map<
    string,
    {
      scale: number;
      spent: bigint;
      limit: bigint;
      incomplete: boolean;
      count: number;
    }
  >();

  for (const budget of active) {
    const currency = (budget.currency ?? fallback).trim().toUpperCase();
    const scale = currencyFractionDigits(currency);
    const spentMinor = parseDecimalToMinorRounded(budget.spent, scale) ?? 0n;
    const limitMinor = parseDecimalToMinorRounded(budget.amount, scale) ?? 0n;
    const acc = byCurrency.get(currency) ?? {
      scale,
      spent: 0n,
      limit: 0n,
      incomplete: false,
      count: 0,
    };
    acc.spent += spentMinor;
    acc.limit += limitMinor;
    acc.incomplete = acc.incomplete || budget.isIncomplete;
    acc.count += 1;
    byCurrency.set(currency, acc);
  }

  return Array.from(byCurrency.entries()).map(([currency, acc]) => ({
    currency,
    spent: minorToDecimalString(acc.spent, acc.scale),
    limit: minorToDecimalString(acc.limit, acc.scale),
    remaining: minorToDecimalString(acc.limit - acc.spent, acc.scale),
    incomplete: acc.incomplete,
    budgetCount: acc.count,
  }));
}
