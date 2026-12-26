import {
  applySearchToQuery,
  buildTransactionQueryParams,
  createMonthTransactionQuery,
  EMPTY_TRANSACTION_QUERY,
  evaluateEmptyFilteredPageAdvance,
  filterTransactions,
  isWalletDisplayNetZero,
  MAX_EMPTY_FILTERED_PAGES,
  paginateTransactions,
  sortTransactionsNewestFirst,
  sortWalletsForDisplay,
  withCustomDateRange,
} from '../query';
import type { ExchangeRate, FinanceTransaction, FinanceWallet } from '../types';

function makeTx(
  overrides: Partial<FinanceTransaction> & { id: string }
): FinanceTransaction {
  return {
    amount: '-10.00',
    reportAmount: null,
    reportCurrency: null,
    description: 'Item',
    categoryId: 'cat-1',
    walletId: 'w-1',
    takenAt: '2026-12-10T12:00:00.000Z',
    createdAt: '2026-12-10T12:00:00.000Z',
    categoryName: 'Food',
    categoryIcon: null,
    categoryColor: null,
    walletName: 'Main',
    walletCurrency: 'USD',
    walletIcon: null,
    walletImageSrc: null,
    reportOptIn: true,
    isAmountConfidential: false,
    isDescriptionConfidential: false,
    isCategoryConfidential: false,
    tags: [],
    creatorFullName: null,
    creatorId: 'user-1',
    platformCreatorId: null,
    transfer: null,
    ...overrides,
  };
}

function makeWallet(
  overrides: Partial<FinanceWallet> & { id: string }
): FinanceWallet {
  return {
    name: 'Wallet',
    description: null,
    balance: '0',
    currency: 'USD',
    type: 'STANDARD',
    icon: null,
    imageSrc: null,
    limit: null,
    statementDate: null,
    paymentDate: null,
    reportOptIn: true,
    wsId: 'ws1',
    createdAt: null,
    archivedAt: null,
    isBalanceHidden: false,
    ...overrides,
  };
}

describe('finance/query', () => {
  test('search clears non-custom month bounds but preserves custom date ranges', () => {
    const monthQuery = createMonthTransactionQuery(
      new Date('2026-12-25T10:00:00.000Z'),
      'Asia/Ho_Chi_Minh'
    );
    expect(monthQuery.startMs).toBe(Date.UTC(2026, 10, 30, 17, 0, 0));
    expect(monthQuery.endMs).toBe(Date.UTC(2026, 11, 31, 17, 0, 0));

    const searched = applySearchToQuery(monthQuery, 'cà phê');
    expect(searched.startMs).toBeNull();
    expect(searched.endMs).toBeNull();

    const custom = withCustomDateRange(
      EMPTY_TRANSACTION_QUERY,
      { year: 2026, month: 12, day: 1 },
      { year: 2026, month: 12, day: 10 },
      'UTC'
    );
    const searchedCustom = applySearchToQuery(custom, 'cà phê');
    expect(searchedCustom.startMs).toBe(Date.UTC(2026, 11, 1, 0, 0, 0));
    expect(searchedCustom.endMs).toBe(Date.UTC(2026, 11, 11, 0, 0, 0));
  });

  test('builds server query params omitting transfer kind and subtracting 1ms from end', () => {
    const custom = withCustomDateRange(
      {
        ...EMPTY_TRANSACTION_QUERY,
        kind: 'expense',
        categoryId: 'c1',
        tagId: 'tag1',
        creatorId: 'u1',
      },
      { year: 2026, month: 12, day: 1 },
      { year: 2026, month: 12, day: 31 },
      'UTC'
    );
    expect(
      buildTransactionQueryParams(custom, {
        limit: 20,
        cursor: 'cur-1',
        search: 'coffee',
        walletId: 'w1',
      })
    ).toEqual({
      limit: '20',
      cursor: 'cur-1',
      q: 'coffee',
      walletId: 'w1',
      transactionType: 'expense',
      categoryIds: 'c1',
      tagIds: 'tag1',
      userIds: 'u1',
      start: '2026-12-01T00:00:00.000Z',
      end: '2026-12-31T23:59:59.999Z',
    });

    // Transfer kind sends no transactionType param
    const transferParams = buildTransactionQueryParams({
      ...EMPTY_TRANSACTION_QUERY,
      kind: 'transfer',
    });
    expect(transferParams['transactionType']).toBeUndefined();
  });

  test('filters by kind, creator/platformCreator, confidential search exclusion, and Vietnamese ILIKE', () => {
    const rows = [
      makeTx({
        id: 't1',
        amount: '50',
        description: 'Lương tháng 12',
        creatorId: 'u1',
      }),
      makeTx({
        id: 't2',
        amount: '-35',
        description: 'Cà phê sữa đá',
        platformCreatorId: 'u2',
        tags: [{ id: 'tg1', name: 'Drink', color: null }],
      }),
      makeTx({ id: 't3', amount: '-10', description: '[CONFIDENTIAL]' }),
      makeTx({ id: 't4', amount: '0', description: 'Zero adjustment' }),
      makeTx({
        id: 't5',
        amount: '-100',
        description: 'Move funds',
        transfer: {
          linkedTransactionId: 't6',
          linkedWalletId: 'w2',
          linkedWalletName: 'Save',
          linkedWalletCurrency: 'USD',
          linkedAmount: '100',
          isOrigin: true,
          isSynthetic: false,
        },
      }),
    ];

    expect(
      filterTransactions(rows, {
        ...EMPTY_TRANSACTION_QUERY,
        kind: 'income',
      }).map((r) => r.id)
    ).toEqual(['t1']);
    expect(
      filterTransactions(rows, {
        ...EMPTY_TRANSACTION_QUERY,
        kind: 'expense',
      }).map((r) => r.id)
    ).toEqual(['t2', 't3']);
    expect(
      filterTransactions(rows, {
        ...EMPTY_TRANSACTION_QUERY,
        kind: 'transfer',
      }).map((r) => r.id)
    ).toEqual(['t5']);
    expect(
      filterTransactions(rows, {
        ...EMPTY_TRANSACTION_QUERY,
        creatorId: 'u2',
      }).map((r) => r.id)
    ).toEqual(['t2']);
    expect(
      filterTransactions(rows, EMPTY_TRANSACTION_QUERY, { search: 'PHÊ' }).map(
        (r) => r.id
      )
    ).toEqual(['t2']);
    expect(
      filterTransactions(rows, EMPTY_TRANSACTION_QUERY, {
        search: 'CONFIDENTIAL',
      })
    ).toEqual([]);
  });

  test('sorts wallets with non-zero balances first, descending converted net, then name asc', () => {
    const rates: readonly ExchangeRate[] = [
      {
        baseCurrency: 'USD',
        targetCurrency: 'VND',
        rate: '25000',
        date: '2026-12-25',
      },
    ];
    const sorted = sortWalletsForDisplay(
      [
        makeWallet({
          id: 'z1',
          name: 'Alpha Zero',
          balance: '0',
          currency: 'USD',
        }),
        makeWallet({
          id: 'v1',
          name: 'VND Wallet',
          balance: '5000000',
          currency: 'VND',
        }), // 200 USD
        makeWallet({ id: 'u2', name: 'beta', balance: '100', currency: 'USD' }),
        makeWallet({
          id: 'u1',
          name: 'Alpha',
          balance: '100',
          currency: 'USD',
        }),
        makeWallet({
          id: 'neg',
          name: 'Credit',
          balance: '-50',
          currency: 'USD',
        }),
      ],
      'USD',
      rates
    );
    expect(sorted.map((w) => w.id)).toEqual(['v1', 'u1', 'u2', 'neg', 'z1']);

    // Small unconvertible USD balance (0.40) stays non-zero under 0-decimal VND workspace currency
    const smallUsd = makeWallet({
      id: 'usd-small',
      name: 'Zeta USD',
      balance: '0.40',
      currency: 'USD',
    });
    const zeroVnd = makeWallet({
      id: 'vnd-zero',
      name: 'Alpha VND',
      balance: '0',
      currency: 'VND',
    });
    expect(isWalletDisplayNetZero(smallUsd, 'VND', [])).toBe(false);
    expect(isWalletDisplayNetZero(zeroVnd, 'VND', [])).toBe(true);
    expect(
      sortWalletsForDisplay([zeroVnd, smallUsd], 'VND', []).map((w) => w.id)
    ).toEqual(['usd-small', 'vnd-zero']);
  });

  test('sorts transactions newest first with deterministic ties, paginates, and caps empty pages at 5', () => {
    const sorted = sortTransactionsNewestFirst([
      makeTx({
        id: 'b',
        takenAt: '2026-12-10T10:00:00.000Z',
        createdAt: '2026-12-10T10:00:00.000Z',
      }),
      makeTx({
        id: 'a',
        takenAt: '2026-12-10T10:00:00.000Z',
        createdAt: '2026-12-10T10:00:00.000Z',
      }),
      makeTx({
        id: 'c',
        takenAt: '2026-12-11T10:00:00.000Z',
        createdAt: '2026-12-11T10:00:00.000Z',
      }),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(['c', 'a', 'b']);

    const page1 = paginateTransactions(sorted, { limit: 2 });
    expect(page1.data.map((t) => t.id)).toEqual(['c', 'a']);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe('local:a');

    const page2 = paginateTransactions(sorted, {
      limit: 2,
      cursor: page1.nextCursor,
    });
    expect(page2.data.map((t) => t.id)).toEqual(['b']);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();

    // Missing cursor returns empty page
    expect(
      paginateTransactions(sorted, { limit: 2, cursor: 'local:missing' })
    ).toEqual({
      data: [],
      hasMore: false,
      nextCursor: null,
    });

    // Empty filtered page cap: advances up to 5 consecutive empty pages, stops at 6th
    expect(MAX_EMPTY_FILTERED_PAGES).toBe(5);
    const fifth = evaluateEmptyFilteredPageAdvance({
      hasFiltersOrSearch: true,
      pageDataLength: 0,
      hasMore: true,
      nextCursor: 'c5',
      previousCursor: 'c4',
      consecutiveEmptyPages: 4,
    });
    expect(fifth).toEqual({ shouldLoadMore: true, nextEmptyPagesCount: 5 });

    const sixth = evaluateEmptyFilteredPageAdvance({
      hasFiltersOrSearch: true,
      pageDataLength: 0,
      hasMore: true,
      nextCursor: 'c6',
      previousCursor: 'c5',
      consecutiveEmptyPages: 5,
    });
    expect(sixth).toEqual({ shouldLoadMore: false, nextEmptyPagesCount: 6 });

    // Stalled cursor stops immediately
    const stalled = evaluateEmptyFilteredPageAdvance({
      hasFiltersOrSearch: true,
      pageDataLength: 0,
      hasMore: true,
      nextCursor: 'c5',
      previousCursor: 'c5',
      consecutiveEmptyPages: 1,
    });
    expect(stalled).toEqual({ shouldLoadMore: false, nextEmptyPagesCount: 0 });
  });
});
