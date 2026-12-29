import {
  buildBudgetBody,
  buildCategoryBody,
  buildCreateTransactionBody,
  buildCreateTransferBody,
  buildTagBody,
  buildUpdateTransactionBody,
  buildUpdateTransferBody,
  buildWalletBody,
  parseBudget,
  parseBudgetStatus,
  parseCategory,
  parseExchangeRate,
  parseInfiniteTransactionResponse,
  parseTag,
  parseTransaction,
  parseTransactionStats,
  parseWallet,
} from '../codec';

describe('finance/codec', () => {
  test('parses flat and nested PostgREST transaction payloads and preserves exact decimals', () => {
    const nested = parseTransaction({
      id: 'tx-1',
      amount: '-125000.50',
      report_amount: -5,
      report_currency: 'USD',
      description: 'Ăn trưa',
      category_id: 'c1',
      wallet_id: 'w1',
      taken_at: '2026-12-25T05:00:00.000Z',
      created_at: '2026-12-25T05:00:01.000Z',
      category: { name: 'Ăn uống' },
      wallet: {
        name: 'Ví chính',
        currency: 'VND',
        icon: 'wallet',
        image_src: '/w.png',
      },
      user: { full_name: 'Minh An' },
      report_opt_in: true,
      tags: [{ id: 'tg1', name: 'Trưa', color: '#FF0000' }],
    });

    expect(nested.amount).toBe('-125000.5');
    expect(nested.categoryName).toBe('Ăn uống');
    expect(nested.walletName).toBe('Ví chính');
    expect(nested.walletCurrency).toBe('VND');
    expect(nested.walletIcon).toBe('wallet');
    expect(nested.walletImageSrc).toBe('/w.png');
    expect(nested.creatorFullName).toBe('Minh An');
    expect(nested.tags).toEqual([
      { id: 'tg1', name: 'Trưa', color: '#FF0000' },
    ]);

    const page = parseInfiniteTransactionResponse({
      data: [{ id: 'tx-2', walletIcon: 'bank', walletImageSrc: '/b.png' }],
      hasMore: true,
      nextCursor: 'cur-2',
    });
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe('cur-2');
    expect(page.data[0]?.walletIcon).toBe('bank');
    expect(page.data[0]?.walletImageSrc).toBe('/b.png');
  });

  test('parses wallet, category, tag, stats, budget, budget status, and rejects invalid exchange rate', () => {
    const wallet = parseWallet({
      id: 'w1',
      name: 'Thẻ tín dụng',
      balance: '-500.25',
      currency: 'USD',
      type: 'CREDIT',
      limit: 5000,
      statement_date: 15,
      payment_date: 5,
      is_balance_hidden: true,
    });
    expect(wallet.balance).toBe('-500.25');
    expect(wallet.limit).toBe('5000');
    expect(wallet.statementDate).toBe(15);
    expect(wallet.isBalanceHidden).toBe(true);

    expect(
      parseCategory({
        id: 'c1',
        name: 'Food',
        is_expense: true,
        transaction_count: 3,
      })
    ).toMatchObject({
      id: 'c1',
      isExpense: true,
      transactionCount: 3,
    });
    expect(
      parseTag({ id: 'tg1', name: 'Trip', color: '#112233' })
    ).toMatchObject({
      id: 'tg1',
      name: 'Trip',
    });
    expect(
      parseTransactionStats({
        totalTransactions: 4,
        totalIncome: 100,
        totalExpense: 40,
        netTotal: 60,
        hasRedactedAmounts: true,
        wallet_currency: 'KWD',
      })
    ).toEqual({
      totalTransactions: 4,
      totalIncome: '100',
      totalExpense: '40',
      netTotal: '60',
      hasRedactedAmounts: true,
      currency: 'KWD',
    });

    const budget = parseBudget({
      id: 'b1',
      name: '  Ăn uống  ',
      amount: '3000000',
      spent: 1500000,
      period: 'custom',
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      alert_threshold: '85',
    });
    expect(budget.name).toBe('Ăn uống');
    expect(budget.period).toBe('custom');
    expect(budget.alertThreshold).toBe(85);

    expect(
      parseBudgetStatus({
        budget_id: 'b1',
        budget_name: 'Ăn uống',
        percentage_used: '82.5',
        is_over_budget: false,
        is_near_threshold: true,
      })
    ).toEqual({
      budgetId: 'b1',
      name: 'Ăn uống',
      percentageUsed: 82.5,
      isOverBudget: false,
      isNearThreshold: true,
    });

    expect(() => parseExchangeRate({ rate: 0 })).toThrow(
      'Invalid exchange rate value'
    );
    expect(() => parseTransaction('not-an-object')).toThrow();
  });

  test('builds request bodies with exact snake_case server field names', () => {
    const takenAt = new Date('2026-12-25T10:30:00.000Z');
    expect(
      buildCreateTransactionBody({
        amount: '-50.00',
        walletId: 'w1',
        takenAt,
        clientTransactionId: 'cid-1',
        description: 'Lunch',
        categoryId: 'c1',
        tagIds: ['t1'],
        reportOptIn: true,
        isAmountConfidential: false,
      })
    ).toEqual({
      amount: -50,
      origin_wallet_id: 'w1',
      taken_at: '2026-12-25T10:30:00.000Z',
      client_transaction_id: 'cid-1',
      description: 'Lunch',
      category_id: 'c1',
      tag_ids: ['t1'],
      report_opt_in: true,
      is_amount_confidential: false,
    });

    expect(
      buildUpdateTransactionBody({
        amount: '100.00',
        walletId: 'w2',
      })
    ).toEqual({
      amount: 100,
      origin_wallet_id: 'w2',
    });

    expect(
      buildCreateTransferBody({
        originWalletId: 'w1',
        destinationWalletId: 'w2',
        amount: '20.00',
        destinationAmount: '245000',
        takenAt,
        clientOriginTransactionId: 'co-1',
        clientDestinationTransactionId: 'cd-1',
      })
    ).toEqual({
      origin_wallet_id: 'w1',
      destination_wallet_id: 'w2',
      amount: 20,
      destination_amount: 245000,
      taken_at: '2026-12-25T10:30:00.000Z',
      client_origin_transaction_id: 'co-1',
      client_destination_transaction_id: 'cd-1',
    });

    expect(
      buildUpdateTransferBody({
        originTransactionId: 'ot-1',
        destinationTransactionId: 'dt-1',
        originWalletId: 'w1',
        destinationWalletId: 'w2',
        amount: '25.00',
        destinationAmount: '625000',
        takenAt,
      })
    ).toEqual({
      origin_transaction_id: 'ot-1',
      destination_transaction_id: 'dt-1',
      origin_wallet_id: 'w1',
      destination_wallet_id: 'w2',
      amount: 25,
      destination_amount: 625000,
      taken_at: '2026-12-25T10:30:00.000Z',
    });

    expect(
      buildWalletBody({
        id: 'w-new',
        name: 'Visa',
        type: 'CREDIT',
        currency: 'USD',
        limit: '2000',
        statementDate: 15,
        paymentDate: 5,
      })
    ).toEqual({
      id: 'w-new',
      name: 'Visa',
      description: null,
      type: 'CREDIT',
      currency: 'USD',
      icon: null,
      image_src: null,
      limit: 2000,
      statement_date: 15,
      payment_date: 5,
    });

    expect(
      buildBudgetBody({
        name: 'Food',
        description: null,
        amount: '500',
        currency: 'USD',
        period: 'monthly',
        startDate: { year: 2026, month: 12, day: 1 },
        endDate: null,
        alertThreshold: 80,
        categoryId: 'c1',
        walletId: null,
      })
    ).toEqual({
      name: 'Food',
      description: null,
      amount: 500,
      currency: 'USD',
      period: 'monthly',
      start_date: '2026-12-01',
      end_date: null,
      alert_threshold: 80,
      category_id: 'c1',
      wallet_id: null,
    });

    expect(
      buildCategoryBody({
        name: 'Food',
        isExpense: true,
        icon: null,
        color: '#FF0000',
      })
    ).toEqual({ name: 'Food', is_expense: true, icon: null, color: '#FF0000' });

    expect(
      buildTagBody({ name: 'Work', color: '#00FF00', description: null })
    ).toEqual({ name: 'Work', color: '#00FF00', description: null });
  });
});
