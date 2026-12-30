// Matches apps/mobile/lib/features/finance/utils/finance_period.dart and widgets/finance_transaction_row.dart

import {
  addCalendarDays,
  addCalendarMonths,
  calendarDayDiff,
  daysInMonth,
  formatDateKey,
  getZonedParts,
  parseTimestamp,
  zonedMidnightUtcMs,
  type CalendarDate,
} from '../shared/zonedTime';
import {
  currencyFractionDigits,
  decimalStringToRational,
  minorToDecimalString,
} from './decimal';
import {
  computeTotalsByCurrency,
  transactionAmountInMinor,
  type CurrencyFlowTotal,
} from './totals';
import type {
  ExchangeRate,
  FinancePeriod,
  FinancePeriodKind,
  FinanceTransaction,
} from './types';

function periodStartDate(
  kind: FinancePeriodKind,
  date: CalendarDate,
  weekday: number
): CalendarDate {
  switch (kind) {
    case 'day':
      return date;
    case 'week':
      return addCalendarDays(date, -(weekday - 1));
    case 'month':
      return { year: date.year, month: date.month, day: 1 };
    case 'year':
      return { year: date.year, month: 1, day: 1 };
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

function periodEndDate(
  kind: FinancePeriodKind,
  start: CalendarDate
): CalendarDate {
  switch (kind) {
    case 'day':
      return addCalendarDays(start, 1);
    case 'week':
      return addCalendarDays(start, 7);
    case 'month':
      return addCalendarMonths(start, 1);
    case 'year':
      return { year: start.year + 1, month: 1, day: 1 };
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

/** Builds a zoned calendar period `[startMs, endMs)` containing `now`. Weeks start Monday. */
export function getFinancePeriod(
  kind: FinancePeriodKind,
  now: Date,
  timeZone: string
): FinancePeriod {
  const parts = getZonedParts(now, timeZone);
  const startDate = periodStartDate(
    kind,
    { year: parts.year, month: parts.month, day: parts.day },
    parts.weekday
  );
  const endDate = periodEndDate(kind, startDate);
  return {
    kind,
    startDate,
    endDate,
    startMs: zonedMidnightUtcMs(
      startDate.year,
      startDate.month,
      startDate.day,
      timeZone
    ),
    endMs: zonedMidnightUtcMs(
      endDate.year,
      endDate.month,
      endDate.day,
      timeZone
    ),
  };
}

/** Shifts a period by `count` steps (negative goes backward). */
export function shiftFinancePeriod(
  period: FinancePeriod,
  count: number,
  timeZone: string
): FinancePeriod {
  let nextStart: CalendarDate;
  switch (period.kind) {
    case 'day':
      nextStart = addCalendarDays(period.startDate, count);
      break;
    case 'week':
      nextStart = addCalendarDays(period.startDate, count * 7);
      break;
    case 'month':
      nextStart = addCalendarMonths(period.startDate, count);
      break;
    case 'year':
      nextStart = { year: period.startDate.year + count, month: 1, day: 1 };
      break;
    default: {
      const exhaustive: never = period.kind;
      return exhaustive;
    }
  }
  const nextEnd = periodEndDate(period.kind, nextStart);
  return {
    kind: period.kind,
    startDate: nextStart,
    endDate: nextEnd,
    startMs: zonedMidnightUtcMs(
      nextStart.year,
      nextStart.month,
      nextStart.day,
      timeZone
    ),
    endMs: zonedMidnightUtcMs(
      nextEnd.year,
      nextEnd.month,
      nextEnd.day,
      timeZone
    ),
  };
}

export function periodBucketCount(period: FinancePeriod): number {
  switch (period.kind) {
    case 'day':
      return 1;
    case 'week':
      return 7;
    case 'month':
      return daysInMonth(period.startDate.year, period.startDate.month);
    case 'year':
      return 12;
    default: {
      const exhaustive: never = period.kind;
      return exhaustive;
    }
  }
}

export function periodBucketOf(
  period: FinancePeriod,
  timestampIso: string | null,
  timeZone: string
): number | null {
  const ts = parseTimestamp(timestampIso);
  if (ts === null) return null;
  const ms = ts.getTime();
  if (ms < period.startMs || ms >= period.endMs) return null;
  const zoned = getZonedParts(ts, timeZone);
  if (period.kind === 'year') {
    return zoned.month - 1;
  }
  const diff = calendarDayDiff(
    { year: zoned.year, month: zoned.month, day: zoned.day },
    period.startDate
  );
  return diff >= 0 && diff < periodBucketCount(period) ? diff : null;
}

export interface PeriodBucketTotals {
  readonly currency: string;
  readonly income: readonly string[];
  /** Per-bucket expense totals as positive magnitudes (>= 0). */
  readonly expense: readonly string[];
  readonly movement: readonly string[];
  readonly totalIncome: string;
  /** Total expense across the period as a positive magnitude (>= 0). */
  readonly totalExpense: string;
  readonly net: string;
  /** Number of cross-currency rows in the period skipped because an exchange rate was missing. */
  readonly missingRateCount: number;
  /** Cross-currency rows in the period skipped because an exchange rate was missing. */
  readonly missingRateTransactions: readonly FinanceTransaction[];
}

/**
 * Computes period chart buckets and cumulative movement using exact BigInt minor units.
 * Cross-currency rows lacking an exchange rate are reported separately in
 * `missingRateTransactions` and `missingRateCount` rather than dropped silently.
 */
export function computePeriodBuckets(
  period: FinancePeriod,
  transactions: readonly FinanceTransaction[],
  currencyCode: string,
  timeZone: string,
  rates: readonly ExchangeRate[] = [],
  includeReportOptOut = true
): PeriodBucketTotals {
  const target = currencyCode.trim().toUpperCase();
  const scale = currencyFractionDigits(target);
  const count = periodBucketCount(period);
  const incomeMinor = Array<bigint>(count).fill(0n);
  const expenseMinor = Array<bigint>(count).fill(0n);
  const missingRateTransactions: FinanceTransaction[] = [];

  for (const tx of transactions) {
    if (tx.transfer !== null || tx.amount === null) continue;
    if (!includeReportOptOut && tx.reportOptIn === false) continue;
    const bucket = periodBucketOf(period, tx.takenAt ?? tx.createdAt, timeZone);
    if (bucket === null) continue;
    const rawAmount = decimalStringToRational(tx.amount);
    if (rawAmount === null) continue;

    const source = (tx.walletCurrency ?? target).trim().toUpperCase();
    const minor = transactionAmountInMinor(tx, source, target, rates);
    if (minor === null) {
      if (source !== target) {
        missingRateTransactions.push(tx);
      }
      continue;
    }
    if (minor >= 0n) {
      incomeMinor[bucket] = (incomeMinor[bucket] ?? 0n) + minor;
    } else {
      expenseMinor[bucket] = (expenseMinor[bucket] ?? 0n) + -minor;
    }
  }

  let running = 0n;
  let totalIncome = 0n;
  let totalExpense = 0n;
  const movement: string[] = [];

  for (let i = 0; i < count; i++) {
    const inc = incomeMinor[i] ?? 0n;
    const exp = expenseMinor[i] ?? 0n;
    totalIncome += inc;
    totalExpense += exp;
    running += inc - exp;
    movement.push(minorToDecimalString(running, scale));
  }

  return {
    currency: target,
    income: incomeMinor.map((v) => minorToDecimalString(v, scale)),
    expense: expenseMinor.map((v) => minorToDecimalString(v, scale)),
    movement,
    totalIncome: minorToDecimalString(totalIncome, scale),
    totalExpense: minorToDecimalString(totalExpense, scale),
    net: minorToDecimalString(totalIncome - totalExpense, scale),
    missingRateCount: missingRateTransactions.length,
    missingRateTransactions,
  };
}

export interface TransactionPeriodGroup {
  readonly key: string;
  readonly startDate: CalendarDate;
  readonly transactions: readonly FinanceTransaction[];
  readonly totalsByCurrency: readonly CurrencyFlowTotal[];
}

/** Groups transactions by zoned calendar period, newest period first. */
export function groupTransactionsByPeriod(
  transactions: readonly FinanceTransaction[],
  kind: FinancePeriodKind,
  fallbackCurrency: string,
  timeZone: string
): readonly TransactionPeriodGroup[] {
  const groups = new Map<
    string,
    {
      startDate: CalendarDate;
      startMs: number;
      transactions: FinanceTransaction[];
    }
  >();

  for (const tx of transactions) {
    const ts = parseTimestamp(tx.takenAt ?? tx.createdAt);
    const period = getFinancePeriod(kind, ts ?? new Date(0), timeZone);
    const key = formatDateKey(period.startDate);
    const existing = groups.get(key);
    if (existing !== undefined) {
      existing.transactions.push(tx);
    } else {
      groups.set(key, {
        startDate: period.startDate,
        startMs: period.startMs,
        transactions: [tx],
      });
    }
  }

  return Array.from(groups.entries())
    .sort(([, a], [, b]) => b.startMs - a.startMs)
    .map(([key, entry]) => ({
      key,
      startDate: entry.startDate,
      transactions: entry.transactions,
      totalsByCurrency: computeTotalsByCurrency(
        entry.transactions,
        fallbackCurrency
      ),
    }));
}
