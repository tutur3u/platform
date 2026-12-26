import {
  applyCategorySign,
  classifyTransactionKind,
  collapseTransferTransactions,
  signedAmountForKind,
} from '../signs';
import {
  computeCategoryTotals,
  computePeriodBuckets,
  computeTotalsByCurrency,
  computeTotalsByWallet,
  computeWorkspaceBalance,
  getFinancePeriod,
  groupTransactionsByPeriod,
  periodBucketCount,
  periodBucketOf,
  shiftFinancePeriod,
} from '../totals';
import type { ExchangeRate, FinanceTransaction, FinanceWallet } from '../types';

function makeTx(
  overrides: Partial<FinanceTransaction> & { id: string }
): FinanceTransaction {
  return {
    amount: null,
    reportAmount: null,
    reportCurrency: null,
    description: null,
    categoryId: null,
    walletId: 'w1',
    takenAt: '2026-12-15T10:00:00.000Z',
    createdAt: '2026-12-15T10:00:00.000Z',
    categoryName: null,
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
    creatorId: null,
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

describe('finance/signs', () => {
  test('applies income, expense, transfer signs and flips sign on category change', () => {
    expect(signedAmountForKind('100', 'income', 'USD')).toBe('100.00');
    expect(signedAmountForKind('-100', 'income', 'USD')).toBe('100.00');
    expect(signedAmountForKind('100', 'expense', 'USD')).toBe('-100.00');
    expect(signedAmountForKind('50000', 'transfer', 'VND', true)).toBe(
      '-50000'
    );
    expect(signedAmountForKind('50000', 'transfer', 'VND', false)).toBe(
      '50000'
    );
    expect(signedAmountForKind('0', 'expense', 'KWD')).toBe('0.000');
    expect(applyCategorySign('-100', false, 'USD')).toBe('100.00');
    expect(applyCategorySign('100', true, 'USD')).toBe('-100.00');
  });

  test('classifies transfers, income, expense, and returns null for zero/redacted amounts', () => {
    expect(classifyTransactionKind(makeTx({ id: 't1', amount: '25.50' }))).toBe(
      'income'
    );
    expect(
      classifyTransactionKind(makeTx({ id: 't2', amount: '-25.50' }))
    ).toBe('expense');
    expect(
      classifyTransactionKind(makeTx({ id: 't3', amount: '0' }))
    ).toBeNull();
    expect(
      classifyTransactionKind(makeTx({ id: 't4', amount: null }))
    ).toBeNull();
    expect(
      classifyTransactionKind(
        makeTx({
          id: 't5',
          amount: '-10',
          transfer: {
            linkedTransactionId: 't6',
            linkedWalletId: 'w2',
            linkedWalletName: 'Savings',
            linkedWalletCurrency: 'USD',
            linkedAmount: '10',
            isOrigin: true,
            isSynthetic: false,
          },
        })
      )
    ).toBe('transfer');
  });

  test('collapses explicit transfer pairs preferring origin leg and pairs synthetic transfers', () => {
    const destLeg = makeTx({
      id: 'tx-dest',
      walletId: 'w2',
      amount: '50',
      transfer: {
        linkedTransactionId: 'tx-orig',
        linkedWalletId: 'w1',
        linkedWalletName: 'Cash',
        linkedWalletCurrency: 'USD',
        linkedAmount: '50',
        isOrigin: false,
        isSynthetic: false,
      },
    });
    const origLeg = makeTx({
      id: 'tx-orig',
      walletId: 'w1',
      amount: '-50',
      transfer: {
        linkedTransactionId: 'tx-dest',
        linkedWalletId: 'w2',
        linkedWalletName: 'Savings',
        linkedWalletCurrency: 'USD',
        linkedAmount: '50',
        isOrigin: true,
        isSynthetic: false,
      },
    });

    const heuristicDest = makeTx({
      id: 'h-dest',
      walletId: 'w2',
      walletName: 'Savings',
      amount: '200000',
      walletCurrency: 'VND',
      reportOptIn: false,
      description: '  Chuyển khoản nội bộ ',
      takenAt: '2026-12-20T08:00:00.000Z',
      tags: [{ id: 'tag2', name: 'Tiết kiệm', color: '#00AA00' }],
    });
    const heuristicOrig = makeTx({
      id: 'h-orig',
      walletId: 'w1',
      walletName: 'Tiền mặt',
      amount: '-200000',
      walletCurrency: 'VND',
      reportOptIn: false,
      description: 'chuyển khoản nội bộ',
      takenAt: '2026-12-20T08:00:00.000Z',
      tags: [{ id: 'tag1', name: 'Nội bộ', color: '#0000AA' }],
    });

    const normal = makeTx({ id: 'normal', amount: '-12.50' });
    const collapsed = collapseTransferTransactions([
      destLeg,
      origLeg,
      heuristicDest,
      heuristicOrig,
      normal,
    ]);

    expect(collapsed).toHaveLength(3);
    expect(collapsed[0]?.id).toBe('tx-orig');
    expect(collapsed[1]?.id).toBe('h-orig');
    expect(collapsed[1]?.transfer?.isSynthetic).toBe(true);
    expect(collapsed[1]?.transfer?.linkedTransactionId).toBe('h-dest');
    expect(collapsed[1]?.tags.map((t) => t.id)).toEqual(['tag1', 'tag2']);
    expect(collapsed[2]?.id).toBe('normal');
  });
});

describe('finance/totals', () => {
  const rates: readonly ExchangeRate[] = [
    {
      baseCurrency: 'USD',
      targetCurrency: 'VND',
      rate: '25000',
      date: '2026-12-25',
    },
  ];

  test('computes workspace balance across currencies and tracks hidden wallets', () => {
    const summary = computeWorkspaceBalance(
      [
        makeWallet({ id: 'w1', balance: '100.10', currency: 'USD' }),
        makeWallet({ id: 'w2', balance: '250000', currency: 'VND' }), // = 10.00 USD
        makeWallet({
          id: 'w3',
          balance: null,
          currency: 'USD',
          isBalanceHidden: true,
        }),
      ],
      'USD',
      rates
    );
    expect(summary).toEqual({
      currency: 'USD',
      totalBalance: '110.10',
      hiddenBalanceCount: 1,
      isTotalHidden: false,
      hasCrossCurrencyWallets: true,
      missingRateCount: 0,
    });

    const allHidden = computeWorkspaceBalance(
      [makeWallet({ id: 'w1', balance: null, isBalanceHidden: true })],
      'USD',
      rates
    );
    expect(allHidden.isTotalHidden).toBe(true);
  });

  test('computes totals per currency, per wallet, and per category without mixing currencies', () => {
    const txs = [
      makeTx({
        id: 't1',
        walletId: 'w1',
        walletCurrency: 'USD',
        amount: '100.10',
        categoryId: 'c1',
        categoryName: 'Salary',
      }),
      makeTx({
        id: 't2',
        walletId: 'w1',
        walletCurrency: 'USD',
        amount: '-0.10',
        categoryId: 'c2',
        categoryName: 'Coffee',
      }),
      makeTx({
        id: 't3',
        walletId: 'w1',
        walletCurrency: 'USD',
        amount: '-0.20',
        categoryId: 'c2',
        categoryName: 'Coffee',
      }),
      makeTx({
        id: 't4',
        walletId: 'w2',
        walletCurrency: 'VND',
        amount: '-50000',
        categoryId: 'c3',
        categoryName: 'Phở bò',
      }),
      // Opted out of report -> included in wallet/currency raw totals, excluded from category report totals
      makeTx({
        id: 't5',
        walletId: 'w1',
        walletCurrency: 'USD',
        amount: '-50.00',
        categoryId: 'c4',
        categoryName: 'Hidden',
        reportOptIn: false,
      }),
      // Transfer -> excluded from all non-transfer totals
      makeTx({
        id: 't6',
        walletId: 'w1',
        walletCurrency: 'USD',
        amount: '-25.00',
        transfer: {
          linkedTransactionId: 't7',
          linkedWalletId: 'w2',
          linkedWalletName: 'VND',
          linkedWalletCurrency: 'VND',
          linkedAmount: '625000',
          isOrigin: true,
          isSynthetic: false,
        },
      }),
    ];

    const byCurrency = computeTotalsByCurrency(txs, 'USD');
    expect(byCurrency).toEqual([
      {
        currency: 'USD',
        income: '100.10',
        expense: '50.30',
        net: '49.80',
        transactionCount: 4,
      },
      {
        currency: 'VND',
        income: '0',
        expense: '50000',
        net: '-50000',
        transactionCount: 1,
      },
    ]);

    const byWallet = computeTotalsByWallet(
      txs,
      [
        makeWallet({ id: 'w1', currency: 'USD' }),
        makeWallet({ id: 'w2', currency: 'VND' }),
      ],
      'USD'
    );
    expect(byWallet).toEqual([
      {
        walletId: 'w1',
        currency: 'USD',
        income: '100.10',
        expense: '50.30',
        net: '49.80',
        transactionCount: 4,
      },
      {
        walletId: 'w2',
        currency: 'VND',
        income: '0',
        expense: '50000',
        net: '-50000',
        transactionCount: 1,
      },
    ]);

    const categories = computeCategoryTotals(txs, 'USD', rates);
    expect(categories.income).toEqual([
      {
        categoryId: 'c1',
        categoryName: 'Salary',
        currency: 'USD',
        amount: '100.10',
      },
    ]);
    // 50000 VND = 2.00 USD > 0.30 USD Coffee, so Phở bò sorts first; opted-out t5 excluded
    expect(categories.expense).toEqual([
      {
        categoryId: 'c3',
        categoryName: 'Phở bò',
        currency: 'USD',
        amount: '2.00',
      },
      {
        categoryId: 'c2',
        categoryName: 'Coffee',
        currency: 'USD',
        amount: '0.30',
      },
    ]);
    expect(categories.missingRateCount).toBe(0);
    expect(categories.missingRateTransactions).toEqual([]);

    // Cross-currency row without an exchange rate is reported separately, never dropped silently
    const eurRow = makeTx({
      id: 't-eur',
      walletId: 'w-eur',
      walletCurrency: 'EUR',
      amount: '-42.00',
      categoryId: 'c5',
      categoryName: 'Travel',
    });
    const withMissingRate = computeCategoryTotals(
      [...txs, eurRow],
      'USD',
      rates
    );
    expect(withMissingRate.missingRateCount).toBe(1);
    expect(withMissingRate.missingRateTransactions.map((r) => r.id)).toEqual([
      't-eur',
    ]);
  });

  test('computes period buckets across leap February, DST transitions, and negative timezone', () => {
    // Leap month Feb 2024 has 29 buckets
    const leapFeb = getFinancePeriod(
      'month',
      new Date('2024-02-29T12:00:00.000Z'),
      'UTC'
    );
    expect(periodBucketCount(leapFeb)).toBe(29);
    expect(periodBucketOf(leapFeb, '2024-02-29T23:59:59.000Z', 'UTC')).toBe(28);
    expect(
      periodBucketOf(leapFeb, '2024-03-01T00:00:00.000Z', 'UTC')
    ).toBeNull();

    // Week containing US spring-forward DST day (2026-03-08 is Sunday, week starts Mon 2026-03-02)
    const dstWeek = getFinancePeriod(
      'week',
      new Date('2026-03-08T15:00:00.000Z'),
      'America/New_York'
    );
    expect(dstWeek.startDate).toEqual({ year: 2026, month: 3, day: 2 });
    expect(dstWeek.endDate).toEqual({ year: 2026, month: 3, day: 9 });
    // 2026-03-08 23:30 EDT = 2026-03-09T03:30:00Z -> still Sunday bucket 6 in NY!
    expect(
      periodBucketOf(dstWeek, '2026-03-09T03:30:00.000Z', 'America/New_York')
    ).toBe(6);

    const nextWeek = shiftFinancePeriod(dstWeek, 1, 'America/New_York');
    expect(nextWeek.startDate).toEqual({ year: 2026, month: 3, day: 9 });

    const buckets = computePeriodBuckets(
      dstWeek,
      [
        makeTx({
          id: 'a',
          amount: '10.00',
          takenAt: '2026-03-02T15:00:00.000Z',
        }),
        makeTx({
          id: 'b',
          amount: '-4.25',
          takenAt: '2026-03-09T03:30:00.000Z',
        }), // bucket 6 in NY
      ],
      'USD',
      'America/New_York'
    );
    expect(buckets.income[0]).toBe('10.00');
    expect(buckets.expense[6]).toBe('4.25');
    expect(buckets.movement[0]).toBe('10.00');
    expect(buckets.movement[6]).toBe('5.75');
    expect(buckets.net).toBe('5.75');
    expect(buckets.missingRateCount).toBe(0);

    // Cross-currency row lacking a rate in computePeriodBuckets is reported separately
    const missingEurBucketTx = makeTx({
      id: 'eur-missing',
      walletCurrency: 'EUR',
      amount: '-15.00',
      takenAt: '2026-03-03T12:00:00.000Z',
    });
    const bucketsWithMissing = computePeriodBuckets(
      dstWeek,
      [missingEurBucketTx],
      'USD',
      'America/New_York',
      []
    );
    expect(bucketsWithMissing.missingRateCount).toBe(1);
    expect(bucketsWithMissing.missingRateTransactions.map((r) => r.id)).toEqual(
      ['eur-missing']
    );
  });

  test('groups transactions by zoned day across year boundary, newest day first', () => {
    const groups = groupTransactionsByPeriod(
      [
        // 2026-12-31 18:00 UTC = 2027-01-01 01:00 in Asia/Ho_Chi_Minh
        makeTx({
          id: 'new-year',
          amount: '50000',
          walletCurrency: 'VND',
          takenAt: '2026-12-31T18:00:00.000Z',
        }),
        // 2026-12-31 16:00 UTC = 2026-12-31 23:00 in Asia/Ho_Chi_Minh
        makeTx({
          id: 'old-year',
          amount: '-20000',
          walletCurrency: 'VND',
          takenAt: '2026-12-31T16:00:00.000Z',
        }),
      ],
      'day',
      'VND',
      'Asia/Ho_Chi_Minh'
    );
    expect(groups.map((g) => g.key)).toEqual(['2027-01-01', '2026-12-31']);
    expect(groups[0]?.totalsByCurrency).toEqual([
      {
        currency: 'VND',
        income: '50000',
        expense: '0',
        net: '50000',
        transactionCount: 1,
      },
    ]);
  });
});
