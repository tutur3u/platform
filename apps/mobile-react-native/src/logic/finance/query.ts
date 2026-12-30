// Matches apps/mobile/lib/data/models/finance/transaction_query.dart, cubit/transaction_list_cubit.dart, utils/wallet_ordering.dart, repositories/finance_repository_local.dart

import { localIlike } from '../shared/searchText';
import {
  addCalendarDays,
  addCalendarMonths,
  getZonedParts,
  parseTimestamp,
  zonedMidnightUtcMs,
  type CalendarDate,
} from '../shared/zonedTime';
import {
  convertCurrencyRational,
  decimalStringToRational,
  type Rational,
} from './decimal';
import type {
  ExchangeRate,
  FinanceTransaction,
  FinanceTransactionKind,
  FinanceTransactionQuery,
  FinanceWallet,
  InfiniteTransactionPage,
} from './types';

export const EMPTY_TRANSACTION_QUERY: FinanceTransactionQuery = {
  kind: 'all',
  categoryId: null,
  tagId: null,
  creatorId: null,
  isCustomDateRange: false,
  startMs: null,
  endMs: null,
};

export const MAX_EMPTY_FILTERED_PAGES = 5;

export function isTransactionQueryEmpty(
  query: FinanceTransactionQuery
): boolean {
  return (
    query.kind === 'all' &&
    query.categoryId === null &&
    query.tagId === null &&
    query.creatorId === null &&
    query.startMs === null &&
    query.endMs === null
  );
}

/** Builds a query scoped to the zoned calendar month containing `now`. */
export function createMonthTransactionQuery(
  now: Date,
  timeZone: string,
  options: {
    readonly kind?: FinanceTransactionKind;
    readonly categoryId?: string | null;
  } = {}
): FinanceTransactionQuery {
  const parts = getZonedParts(now, timeZone);
  const startDate: CalendarDate = {
    year: parts.year,
    month: parts.month,
    day: 1,
  };
  const endDate = addCalendarMonths(startDate, 1);
  return {
    kind: options.kind ?? 'all',
    categoryId: options.categoryId ?? null,
    tagId: null,
    creatorId: null,
    isCustomDateRange: false,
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

/** Applies an inclusive custom calendar date range `[first, last]` in `timeZone`. */
export function withCustomDateRange(
  query: FinanceTransactionQuery,
  first: CalendarDate,
  last: CalendarDate,
  timeZone: string
): FinanceTransactionQuery {
  const exclusiveEnd = addCalendarDays(last, 1);
  return {
    ...query,
    isCustomDateRange: true,
    startMs: zonedMidnightUtcMs(first.year, first.month, first.day, timeZone),
    endMs: zonedMidnightUtcMs(
      exclusiveEnd.year,
      exclusiveEnd.month,
      exclusiveEnd.day,
      timeZone
    ),
  };
}

/**
 * Updates `query` when search text changes: non-empty search clears non-custom
 * period bounds so global search covers all time, while preserving custom ranges.
 */
export function applySearchToQuery(
  query: FinanceTransactionQuery,
  search: string
): FinanceTransactionQuery {
  if (search.length === 0 || query.isCustomDateRange) {
    return query;
  }
  return {
    ...query,
    startMs: null,
    endMs: null,
  };
}

/**
 * Builds query parameters for the infinite transactions and stats endpoints.
 * Transfers have no server-side kind parameter and are filtered client-side.
 */
export function buildTransactionQueryParams(
  query: FinanceTransactionQuery,
  options: {
    readonly limit?: number;
    readonly cursor?: string | null;
    readonly search?: string | null;
    readonly walletId?: string | null;
  } = {}
): Record<string, string> {
  const params: Record<string, string> = {};
  if (options.limit !== undefined) {
    params['limit'] = String(options.limit);
  }
  if (options.cursor !== undefined && options.cursor !== null) {
    params['cursor'] = options.cursor;
  }
  if (
    options.search !== undefined &&
    options.search !== null &&
    options.search.length > 0
  ) {
    params['q'] = options.search;
  }
  if (
    options.walletId !== undefined &&
    options.walletId !== null &&
    options.walletId.length > 0
  ) {
    params['walletId'] = options.walletId;
  }

  switch (query.kind) {
    case 'income':
      params['transactionType'] = 'income';
      break;
    case 'expense':
      params['transactionType'] = 'expense';
      break;
    case 'all':
    case 'transfer':
      break;
    default: {
      const exhaustive: never = query.kind;
      return exhaustive;
    }
  }

  if (query.categoryId !== null) params['categoryIds'] = query.categoryId;
  if (query.tagId !== null) params['tagIds'] = query.tagId;
  if (query.creatorId !== null) params['userIds'] = query.creatorId;
  if (query.startMs !== null)
    params['start'] = new Date(query.startMs).toISOString();
  if (query.endMs !== null) {
    params['end'] = new Date(query.endMs - 1).toISOString();
  }
  return params;
}

/** Tests whether a transaction matches query filters, wallet scope, and ILIKE search. */
export function matchesTransactionQuery(
  transaction: FinanceTransaction,
  query: FinanceTransactionQuery,
  options: {
    readonly walletId?: string | null;
    readonly search?: string | null;
  } = {}
): boolean {
  const walletFilter = options.walletId ?? null;
  if (
    walletFilter !== null &&
    walletFilter.length > 0 &&
    transaction.walletId !== walletFilter
  ) {
    return false;
  }

  const search = options.search ?? '';
  if (search.length > 0) {
    if (
      transaction.description === null ||
      transaction.description === '[CONFIDENTIAL]' ||
      !localIlike(transaction.description, search)
    ) {
      return false;
    }
  }

  const isTransfer = transaction.transfer !== null;
  const amountVal =
    transaction.amount === null
      ? null
      : decimalStringToRational(transaction.amount);
  const amountNum = amountVal?.num ?? 0n;

  let kindMatches: boolean;
  switch (query.kind) {
    case 'all':
      kindMatches = true;
      break;
    case 'income':
      kindMatches = !isTransfer && amountNum > 0n;
      break;
    case 'expense':
      kindMatches = !isTransfer && amountNum < 0n;
      break;
    case 'transfer':
      kindMatches = isTransfer;
      break;
    default: {
      const exhaustive: never = query.kind;
      return exhaustive;
    }
  }
  if (!kindMatches) return false;

  if (
    query.categoryId !== null &&
    transaction.categoryId !== query.categoryId
  ) {
    return false;
  }
  if (
    query.tagId !== null &&
    !transaction.tags.some((t) => t.id === query.tagId)
  ) {
    return false;
  }
  if (
    query.creatorId !== null &&
    transaction.creatorId !== query.creatorId &&
    transaction.platformCreatorId !== query.creatorId
  ) {
    return false;
  }

  const at = parseTimestamp(transaction.takenAt ?? transaction.createdAt);
  if (query.startMs !== null && (at === null || at.getTime() < query.startMs)) {
    return false;
  }
  if (query.endMs !== null && (at === null || at.getTime() >= query.endMs)) {
    return false;
  }
  return true;
}

/** Filters transactions by query, walletId, and search without mutating the input array. */
export function filterTransactions(
  transactions: readonly FinanceTransaction[],
  query: FinanceTransactionQuery,
  options: {
    readonly walletId?: string | null;
    readonly search?: string | null;
  } = {}
): FinanceTransaction[] {
  return transactions.filter((tx) =>
    matchesTransactionQuery(tx, query, options)
  );
}

/** Sorts transactions by `takenAt ?? createdAt` descending, then `createdAt` desc, then `id` asc. */
export function sortTransactionsNewestFirst(
  transactions: readonly FinanceTransaction[]
): FinanceTransaction[] {
  return [...transactions].sort((a, b) => {
    const aPrimary = parseTimestamp(a.takenAt ?? a.createdAt)?.getTime() ?? 0;
    const bPrimary = parseTimestamp(b.takenAt ?? b.createdAt)?.getTime() ?? 0;
    if (bPrimary !== aPrimary) return bPrimary - aPrimary;

    const aCreated = parseTimestamp(a.createdAt)?.getTime() ?? 0;
    const bCreated = parseTimestamp(b.createdAt)?.getTime() ?? 0;
    if (bCreated !== aCreated) return bCreated - aCreated;

    return a.id.localeCompare(b.id);
  });
}

const ZERO_RATIONAL: Rational = { num: 0n, den: 1n };
const WALLET_ZERO_TOLERANCE_DEN = 1_000_000n; // 1e-6, matching wallet_ordering.dart

function walletDisplayNetRational(
  wallet: FinanceWallet,
  workspaceCurrency: string,
  rates: readonly ExchangeRate[]
): Rational {
  if (wallet.balance === null) return ZERO_RATIONAL;
  const target = workspaceCurrency.trim().toUpperCase();
  const walletCurrency =
    (wallet.currency ?? target).trim().toUpperCase() || target;
  if (walletCurrency === target) {
    return decimalStringToRational(wallet.balance) ?? ZERO_RATIONAL;
  }
  return (
    convertCurrencyRational(wallet.balance, walletCurrency, target, rates) ??
    decimalStringToRational(wallet.balance) ??
    ZERO_RATIONAL
  );
}

function isRationalNearZero(value: Rational): boolean {
  const absNum = value.num < 0n ? -value.num : value.num;
  return absNum * WALLET_ZERO_TOLERANCE_DEN < value.den;
}

/** Whether a wallet's converted (or raw fallback) display net is effectively zero (< 1e-6). */
export function isWalletDisplayNetZero(
  wallet: FinanceWallet,
  workspaceCurrency: string,
  rates: readonly ExchangeRate[]
): boolean {
  return isRationalNearZero(
    walletDisplayNetRational(wallet, workspaceCurrency, rates)
  );
}

/**
 * Sorts wallets for display: non-zero display net first, then descending
 * converted net balance, then case-insensitive name ascending.
 */
export function sortWalletsForDisplay(
  wallets: readonly FinanceWallet[],
  workspaceCurrency: string,
  rates: readonly ExchangeRate[]
): FinanceWallet[] {
  return [...wallets].sort((a, b) => {
    const aNet = walletDisplayNetRational(a, workspaceCurrency, rates);
    const bNet = walletDisplayNetRational(b, workspaceCurrency, rates);
    const aZero = isRationalNearZero(aNet);
    const bZero = isRationalNearZero(bNet);

    if (aZero !== bZero) {
      return aZero ? 1 : -1;
    }
    const lhs = bNet.num * aNet.den;
    const rhs = aNet.num * bNet.den;
    if (lhs !== rhs) {
      return lhs > rhs ? 1 : -1;
    }
    const aName = (a.name ?? '').toLowerCase();
    const bName = (b.name ?? '').toLowerCase();
    return aName < bName ? -1 : aName > bName ? 1 : 0;
  });
}

/**
 * Local cursor pagination matching `finance_repository_local.dart`:
 * slices `limit` rows after `cursor` (`local:<id>` or anchored id) using `limit + 1` lookahead.
 */
export function paginateTransactions(
  transactions: readonly FinanceTransaction[],
  options: {
    readonly limit: number;
    readonly cursor?: string | null;
    readonly anchorId?: string | null;
  }
): InfiniteTransactionPage {
  const safeLimit = Math.max(1, Math.trunc(options.limit));
  const cursor = options.cursor ?? null;

  let startIndex = 0;
  if (cursor !== null) {
    const idx = transactions.findIndex((row) =>
      cursor.startsWith('local:')
        ? `local:${row.id}` === cursor
        : options.anchorId !== undefined &&
          options.anchorId !== null &&
          row.id === options.anchorId
    );
    if (idx < 0) {
      return { data: [], hasMore: false, nextCursor: null };
    }
    startIndex = idx + 1;
  }

  const window = transactions.slice(startIndex, startIndex + safeLimit + 1);
  const hasMore = window.length > safeLimit;
  const page = hasMore ? window.slice(0, safeLimit) : window;
  const lastRow = page[page.length - 1];
  return {
    data: page,
    hasMore,
    nextCursor: hasMore && lastRow !== undefined ? `local:${lastRow.id}` : null,
  };
}

/**
 * Decides whether a filtered infinite list should automatically fetch the next
 * page after receiving an empty filtered page, bounded by `MAX_EMPTY_FILTERED_PAGES`.
 */
export function evaluateEmptyFilteredPageAdvance(input: {
  readonly hasFiltersOrSearch: boolean;
  readonly pageDataLength: number;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly previousCursor: string | null;
  readonly consecutiveEmptyPages: number;
}): { readonly shouldLoadMore: boolean; readonly nextEmptyPagesCount: number } {
  if (
    input.hasFiltersOrSearch &&
    input.pageDataLength === 0 &&
    input.hasMore &&
    input.nextCursor !== null &&
    input.nextCursor !== input.previousCursor
  ) {
    const nextCount = input.consecutiveEmptyPages + 1;
    return {
      shouldLoadMore: nextCount <= MAX_EMPTY_FILTERED_PAGES,
      nextEmptyPagesCount: nextCount,
    };
  }
  return { shouldLoadMore: false, nextEmptyPagesCount: 0 };
}
