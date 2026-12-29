import type { Locale } from '../../l10n';
import {
  currencyFractionDigits,
  decimalStringToRational,
  minorToDecimalString,
  parseDecimalToMinorRounded,
} from '../../logic/finance/decimal';
import {
  getFinancePeriod,
  periodBucketCount,
  periodBucketOf,
  shiftFinancePeriod,
} from '../../logic/finance/periods';
import { transactionAmountInMinor } from '../../logic/finance/totals';
import type {
  FinancePeriod,
  FinanceTransaction,
} from '../../logic/finance/types';
import {
  addCalendarDays,
  formatDateKey,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import type {
  BuildFinanceReportOptions,
  FinanceReportBucketBar,
  FinanceReportCategoryTotal,
  FinanceReportMovementPoint,
  FinanceReportPeriodKind,
  FinanceWalletReportResult,
} from './reportTypes';

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function ratioPercentBigInt(part: bigint, peak: bigint): number {
  if (peak <= 0n || part <= 0n) return 0;
  const pct = (part * 100n) / peak;
  if (pct <= 0n) return 1;
  return pct > 100n ? 100 : Number(pct);
}

function isIncludedTransaction(
  period: FinancePeriod,
  tx: FinanceTransaction,
  timeZone: string
): number | null {
  if (tx.transfer !== null || tx.reportOptIn === false || tx.amount === null) {
    return null;
  }
  return periodBucketOf(period, tx.takenAt ?? tx.createdAt, timeZone);
}

function bucketDateFor(period: FinancePeriod, index: number): CalendarDate {
  if (period.kind === 'year') {
    return { year: period.startDate.year, month: index + 1, day: 1 };
  }
  return addCalendarDays(period.startDate, index);
}

function bucketLabelFor(
  period: FinancePeriod,
  index: number,
  locale: Locale
): string {
  const date = bucketDateFor(period, index);
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day));
  const intlLocale = locale === 'vi' ? 'vi-VN' : 'en-US';
  try {
    if (period.kind === 'year') {
      return new Intl.DateTimeFormat(intlLocale, {
        month: 'short',
        timeZone: 'UTC',
      }).format(utc);
    }
    if (period.kind === 'week') {
      return new Intl.DateTimeFormat(intlLocale, {
        weekday: 'short',
        timeZone: 'UTC',
      }).format(utc);
    }
    return String(date.day);
  } catch {
    return period.kind === 'year' ? `${date.month}` : `${date.day}`;
  }
}

/**
 * Builds an exact BigInt minor-unit report for a single wallet or across all
 * report-opted-in wallets. Matches Flutter `FinanceWalletReport` and
 * `FinanceWalletReport.workspace`:
 * - Excludes transfers, `reportOptIn === false`, redacted (`amount === null`), and out-of-period rows
 * - Never sums different currencies together
 * - Uses server `reportAmount`/`reportCurrency` when available, otherwise converts via USD-pivoted rates
 * - Reports missing exchange rates instead of silently mixing currencies
 */
export function buildFinanceWalletReport(
  options: BuildFinanceReportOptions,
  locale: Locale = 'en'
): FinanceWalletReportResult {
  const {
    period,
    transactions,
    selectedWallet,
    reportWallets,
    workspaceCurrency,
    exchangeRates,
    timeZone,
  } = options;

  const isWorkspaceReport = selectedWallet === null;
  const reportWalletCurrencies = new Map<string, string | null>();
  for (const wallet of reportWallets) {
    if (wallet.reportOptIn !== false) {
      reportWalletCurrencies.set(wallet.id, wallet.currency);
    }
  }

  let targetCurrency: string;
  if (isWorkspaceReport) {
    const serverCurrency = transactions
      .map((tx) => tx.reportCurrency?.trim().toUpperCase())
      .find((code): code is string => Boolean(code && code.length > 0));
    targetCurrency = (serverCurrency ?? workspaceCurrency).trim().toUpperCase();
  } else {
    targetCurrency = (selectedWallet.currency ?? workspaceCurrency)
      .trim()
      .toUpperCase();
  }

  const scale = currencyFractionDigits(targetCurrency);
  const bucketCount = periodBucketCount(period);
  const bucketIncome = Array<bigint>(bucketCount).fill(0n);
  const bucketExpense = Array<bigint>(bucketCount).fill(0n);

  const incomeCategories = new Map<
    string,
    { id: string | null; name: string | null; minor: bigint }
  >();
  const expenseCategories = new Map<
    string,
    { id: string | null; name: string | null; minor: bigint }
  >();

  let hasRows = false;
  let converted = false;
  let missingRateCount = 0;
  const missingCurrencies = new Set<string>();
  let excludedOtherCurrencyCount = 0;
  const excludedOtherCurrencies = new Set<string>();

  for (const tx of transactions) {
    const bucket = isIncludedTransaction(period, tx, timeZone);
    if (bucket === null) continue;

    if (isWorkspaceReport) {
      if (tx.walletId === null || !reportWalletCurrencies.has(tx.walletId)) {
        continue;
      }
      const source = (
        tx.walletCurrency ??
        reportWalletCurrencies.get(tx.walletId) ??
        ''
      )
        .trim()
        .toUpperCase();
      if (source.length === 0) {
        missingRateCount += 1;
        missingCurrencies.add('?');
        continue;
      }
      const minor = transactionAmountInMinor(
        tx,
        source,
        targetCurrency,
        exchangeRates
      );
      if (minor === null) {
        missingRateCount += 1;
        missingCurrencies.add(source);
        continue;
      }
      if (source !== targetCurrency) {
        converted = true;
      }
      hasRows = true;
      accumulateBucketAndCategory(
        bucket,
        minor,
        tx,
        bucketIncome,
        bucketExpense,
        incomeCategories,
        expenseCategories
      );
    } else {
      if (tx.walletId !== null && tx.walletId !== selectedWallet.id) {
        continue;
      }
      const rowCurrency = tx.walletCurrency?.trim().toUpperCase();
      if (
        rowCurrency &&
        targetCurrency.length > 0 &&
        rowCurrency !== targetCurrency
      ) {
        excludedOtherCurrencyCount += 1;
        excludedOtherCurrencies.add(rowCurrency);
        continue;
      }
      if (tx.amount === null || decimalStringToRational(tx.amount) === null) {
        continue;
      }
      const minor = parseDecimalToMinorRounded(tx.amount, scale);
      if (minor === null) continue;
      hasRows = true;
      accumulateBucketAndCategory(
        bucket,
        minor,
        tx,
        bucketIncome,
        bucketExpense,
        incomeCategories,
        expenseCategories
      );
    }
  }

  if (isWorkspaceReport && missingRateCount > 0) {
    return {
      kind: 'missing-rates',
      missingCurrencies: Array.from(missingCurrencies).sort(),
      excludedCount: missingRateCount,
    };
  }

  let totalIncome = 0n;
  let totalExpense = 0n;
  let peakBar = 0n;
  for (let i = 0; i < bucketCount; i++) {
    const inc = bucketIncome[i] ?? 0n;
    const exp = bucketExpense[i] ?? 0n;
    totalIncome += inc;
    totalExpense += exp;
    if (inc > peakBar) peakBar = inc;
    if (exp > peakBar) peakBar = exp;
  }

  const buckets: FinanceReportBucketBar[] = [];
  const movementMinor: bigint[] = [];
  let running = 0n;
  let minMove = 0n;
  let maxMove = 0n;

  for (let i = 0; i < bucketCount; i++) {
    const inc = bucketIncome[i] ?? 0n;
    const exp = bucketExpense[i] ?? 0n;
    running += inc - exp;
    movementMinor.push(running);
    if (running < minMove) minMove = running;
    if (running > maxMove) maxMove = running;
    buckets.push({
      index: i,
      label: bucketLabelFor(period, i, locale),
      income: minorToDecimalString(inc, scale),
      expense: minorToDecimalString(exp, scale),
      incomeMinor: inc,
      expenseMinor: exp,
      incomePercent: ratioPercentBigInt(inc, peakBar),
      expensePercent: ratioPercentBigInt(exp, peakBar),
    });
  }

  const moveSpan = maxMove - minMove;
  const movement: FinanceReportMovementPoint[] = movementMinor.map(
    (minor, index) => {
      const date = bucketDateFor(period, index);
      const ratioPercent =
        moveSpan === 0n ? 50 : ratioPercentBigInt(minor - minMove, moveSpan);
      return {
        key: formatDateKey(date),
        label: bucketLabelFor(period, index, locale),
        value: minorToDecimalString(minor, scale),
        minor,
        ratioPercent,
      };
    }
  );

  const sortCategories = (
    map: Map<string, { id: string | null; name: string | null; minor: bigint }>
  ): FinanceReportCategoryTotal[] =>
    Array.from(map.values())
      .sort((a, b) => (b.minor > a.minor ? 1 : b.minor < a.minor ? -1 : 0))
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        currency: targetCurrency,
        amount: minorToDecimalString(entry.minor, scale),
        minor: entry.minor,
      }));

  const netMinor = totalIncome - totalExpense;

  return {
    kind: 'ready',
    report: {
      currency: targetCurrency,
      converted,
      hasRows,
      income: minorToDecimalString(totalIncome, scale),
      expense: minorToDecimalString(totalExpense, scale),
      net: minorToDecimalString(netMinor, scale),
      incomeMinor: totalIncome,
      expenseMinor: totalExpense,
      netMinor,
      buckets,
      movement,
      incomeCategories: sortCategories(incomeCategories),
      expenseCategories: sortCategories(expenseCategories),
      excludedOtherCurrencyCount,
      excludedOtherCurrencyCurrencies: Array.from(
        excludedOtherCurrencies
      ).sort(),
    },
  };
}

function accumulateBucketAndCategory(
  bucket: number,
  minor: bigint,
  tx: FinanceTransaction,
  bucketIncome: bigint[],
  bucketExpense: bigint[],
  incomeCategories: Map<
    string,
    { id: string | null; name: string | null; minor: bigint }
  >,
  expenseCategories: Map<
    string,
    { id: string | null; name: string | null; minor: bigint }
  >
): void {
  if (minor >= 0n) {
    bucketIncome[bucket] = (bucketIncome[bucket] ?? 0n) + minor;
  } else {
    bucketExpense[bucket] = (bucketExpense[bucket] ?? 0n) + absBigInt(minor);
  }
  if (minor === 0n) return;

  const targetMap = minor > 0n ? incomeCategories : expenseCategories;
  const magnitude = absBigInt(minor);
  const key = `${tx.categoryId ?? ''}::${tx.categoryName ?? ''}`;
  const existing = targetMap.get(key);
  if (existing) {
    existing.minor += magnitude;
  } else {
    targetMap.set(key, {
      id: tx.categoryId,
      name: tx.categoryName,
      minor: magnitude,
    });
  }
}

/** Returns true when advancing `period` by 1 step does not start after `now`. */
export function canAdvanceReportPeriod(
  period: FinancePeriod,
  now: Date,
  timeZone: string
): boolean {
  const next = shiftFinancePeriod(period, 1, timeZone);
  return next.startMs <= now.getTime();
}

/** Switches period granularity while anchoring to `now` if current or same kind. */
export function switchReportPeriodKind(
  current: FinancePeriod,
  nextKind: FinanceReportPeriodKind,
  now: Date,
  timeZone: string
): FinancePeriod {
  const nowMs = now.getTime();
  const containsNow = nowMs >= current.startMs && nowMs < current.endMs;
  const anchor =
    current.kind === nextKind || containsNow ? now : new Date(current.startMs);
  return getFinancePeriod(nextKind, anchor, timeZone);
}

/** Formats a report period label ("16 – 22 Nov 2026", "November 2026", "2026"). */
export function formatReportPeriodLabel(
  period: FinancePeriod,
  locale: Locale
): string {
  const intlLocale = locale === 'vi' ? 'vi-VN' : 'en-US';
  const startUtc = new Date(
    Date.UTC(
      period.startDate.year,
      period.startDate.month - 1,
      period.startDate.day
    )
  );
  try {
    if (period.kind === 'year') {
      return String(period.startDate.year);
    }
    if (period.kind === 'month') {
      return new Intl.DateTimeFormat(intlLocale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(startUtc);
    }
    const last = addCalendarDays(period.startDate, 6);
    const lastUtc = new Date(Date.UTC(last.year, last.month - 1, last.day));
    const sameMonth = last.month === period.startDate.month;
    const head = sameMonth
      ? String(period.startDate.day)
      : new Intl.DateTimeFormat(intlLocale, {
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        }).format(startUtc);
    const tail = new Intl.DateTimeFormat(intlLocale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(lastUtc);
    return `${head} – ${tail}`;
  } catch {
    return formatDateKey(period.startDate);
  }
}

export function formatReportStartDate(
  period: FinancePeriod,
  locale: Locale
): string {
  const intlLocale = locale === 'vi' ? 'vi-VN' : 'en-US';
  const utc = new Date(
    Date.UTC(
      period.startDate.year,
      period.startDate.month - 1,
      period.startDate.day
    )
  );
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(utc);
  } catch {
    return formatDateKey(period.startDate);
  }
}
