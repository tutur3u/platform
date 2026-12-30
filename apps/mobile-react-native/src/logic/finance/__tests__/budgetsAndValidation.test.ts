import {
  computeBudgetProgress,
  daysLeftUntil,
  resolveBudgetsCurrency,
  summarizeMonthlyBudgetsByCurrency,
} from '../budgets';
import { toAmountInputText } from '../amountExpression';
import {
  computeAutoFillDestinationAmount,
  parseBudgetAmountInput,
  validateBudgetForm,
  validateCategoryForm,
  validateTagForm,
  validateTransactionForm,
  validateWalletForm,
} from '../validation';
import type { ExchangeRate, FinanceBudget, FinanceWallet } from '../types';

function makeBudget(
  overrides: Partial<FinanceBudget> & { id: string }
): FinanceBudget {
  return {
    name: 'Groceries',
    description: null,
    amount: '500.00',
    spent: '200.00',
    currency: 'USD',
    isIncomplete: false,
    period: 'monthly',
    startDate: { year: 2026, month: 12, day: 1 },
    endDate: null,
    alertThreshold: 80,
    categoryId: null,
    walletId: null,
    ...overrides,
  };
}

describe('finance/budgets', () => {
  test('computes exact health thresholds, zero limits, remaining, and daily pace across DST & leap day', () => {
    // 400 / 500 = exactly 80% -> nearLimit
    const near = computeBudgetProgress(
      makeBudget({
        id: 'b1',
        amount: '500.00',
        spent: '400.00',
        alertThreshold: null,
      }),
      'USD',
      new Date('2026-12-22T12:00:00.000Z'),
      'UTC'
    );
    expect(near.effectiveThreshold).toBe(80);
    expect(near.health).toBe('nearLimit');
    expect(near.remaining).toBe('100.00');
    expect(near.daysLeft).toBe(10); // Dec 22..31 inclusive
    expect(near.perDayRemaining).toBe('10.00');

    // Over budget -> perDayRemaining is null
    const over = computeBudgetProgress(
      makeBudget({ id: 'b2', amount: '100.00', spent: '100.01' }),
      'USD',
      new Date('2026-12-25T12:00:00.000Z'),
      'UTC'
    );
    expect(over.health).toBe('over');
    expect(over.remaining).toBe('-0.01');
    expect(over.perDayRemaining).toBeNull();

    // Zero limit with zero spent -> progress 0, onTrack
    const zero = computeBudgetProgress(
      makeBudget({ id: 'b3', amount: '0', spent: '0', currency: 'VND' }),
      'VND',
      new Date('2024-02-28T12:00:00.000Z'),
      'Asia/Ho_Chi_Minh'
    );
    expect(zero.progress).toBe(0);
    expect(zero.health).toBe('onTrack');
    expect(zero.periodEnd).toEqual({ year: 2024, month: 2, day: 29 });
    expect(zero.daysLeft).toBe(2); // Feb 28 & Feb 29

    // Past custom end date -> daysLeft 0, perDayRemaining null
    expect(
      daysLeftUntil(
        { year: 2026, month: 11, day: 30 },
        new Date('2026-12-01T00:30:00.000Z'),
        'UTC'
      )
    ).toBe(0);
  });

  test('keeps multi-currency monthly budget summaries separate and filters inactive/yearly budgets', () => {
    const now = new Date('2026-12-25T10:00:00.000Z');
    const wallets: readonly FinanceWallet[] = [
      {
        id: 'w-usd',
        name: 'USD',
        description: null,
        balance: '1000',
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
      },
    ];
    const budgets: readonly FinanceBudget[] = [
      makeBudget({
        id: 'usd-1',
        currency: 'USD',
        amount: '500.00',
        spent: '200.10',
      }),
      makeBudget({
        id: 'usd-2',
        currency: 'USD',
        amount: '100.00',
        spent: '0.20',
        isIncomplete: true,
      }),
      makeBudget({
        id: 'vnd-1',
        currency: 'VND',
        amount: '5000000',
        spent: '1000000',
      }),
      makeBudget({
        id: 'future',
        currency: 'USD',
        startDate: { year: 2027, month: 1, day: 1 },
      }),
      makeBudget({ id: 'yearly', currency: 'USD', period: 'yearly' }),
    ];

    expect(
      resolveBudgetsCurrency({
        statsCurrency: null,
        budgets,
        workspaceCurrency: 'VND',
      })
    ).toBe('USD');

    const summaries = summarizeMonthlyBudgetsByCurrency(
      budgets,
      wallets,
      'USD',
      now,
      'UTC'
    );
    expect(summaries).toEqual([
      {
        currency: 'USD',
        spent: '200.30',
        limit: '600.00',
        remaining: '399.70',
        incomplete: true,
        budgetCount: 2,
      },
      {
        currency: 'VND',
        spent: '1000000',
        limit: '5000000',
        remaining: '4000000',
        incomplete: false,
        budgetCount: 1,
      },
    ]);
  });
});

describe('finance/validation', () => {
  const rates: readonly ExchangeRate[] = [
    {
      baseCurrency: 'USD',
      targetCurrency: 'VND',
      rate: '25000',
      date: '2026-12-25',
    },
  ];

  test('validates transaction & transfer forms with exact ARB keys and cross-currency auto-fill', () => {
    expect(
      validateTransactionForm({
        isTransfer: false,
        walletId: null,
        destinationWalletId: null,
        categoryId: 'c1',
        amountText: '10',
        destinationAmountText: '',
        sourceCurrency: 'USD',
        destinationCurrency: 'USD',
        isDestinationOverridden: false,
        exchangeRates: rates,
      })
    ).toEqual({ ok: false, errorKey: 'financeSelectWalletAndCategoryFirst' });

    expect(
      validateTransactionForm({
        isTransfer: true,
        walletId: 'w1',
        destinationWalletId: 'w1',
        categoryId: null,
        amountText: '10',
        destinationAmountText: '',
        sourceCurrency: 'USD',
        destinationCurrency: 'USD',
        isDestinationOverridden: false,
        exchangeRates: rates,
      })
    ).toEqual({ ok: false, errorKey: 'financeWalletsMustBeDifferent' });

    // Cross-currency auto-fill when destination is empty
    expect(
      validateTransactionForm({
        isTransfer: true,
        walletId: 'w1',
        destinationWalletId: 'w2',
        categoryId: null,
        amountText: '10',
        destinationAmountText: '',
        sourceCurrency: 'USD',
        destinationCurrency: 'VND',
        isDestinationOverridden: false,
        exchangeRates: rates,
      })
    ).toEqual({
      ok: true,
      sourceAmountMinor: 1000n,
      sourceAmount: '10.00',
      destinationAmountMinor: 250000n,
      destinationAmount: '250000',
    });

    // Manual override blocks auto-fill recomputation
    expect(
      computeAutoFillDestinationAmount({
        isTransfer: true,
        isDestinationOverridden: true,
        sourceAmountText: '20',
        sourceCurrency: 'USD',
        destinationCurrency: 'VND',
        exchangeRates: rates,
      })
    ).toBeNull();

    // Missing rate + empty destination -> financeInvalidDestinationAmount
    expect(
      validateTransactionForm({
        isTransfer: true,
        walletId: 'w1',
        destinationWalletId: 'w2',
        categoryId: null,
        amountText: '10',
        destinationAmountText: '',
        sourceCurrency: 'USD',
        destinationCurrency: 'GBP',
        isDestinationOverridden: false,
        exchangeRates: rates,
      })
    ).toEqual({ ok: false, errorKey: 'financeInvalidDestinationAmount' });
  });

  test('validates wallet, budget, category, and tag forms with exact ARB keys', () => {
    expect(
      validateWalletForm({
        name: '   ',
        description: 'a'.repeat(501),
        type: 'CREDIT',
        limitText: '0',
        statementDateText: '32',
        paymentDateText: '0',
      })
    ).toEqual({
      name: 'financeWalletNameRequired',
      description: 'financeWalletDescriptionTooLong',
      limit: 'financeWalletCreditLimitRequired',
      statementDate: 'financeWalletDateRequired',
      paymentDate: 'financeWalletDateRequired',
    });

    expect(
      validateWalletForm({
        name: 'Tiền mặt',
        description: 'a'.repeat(500),
        type: 'STANDARD',
        limitText: '',
        statementDateText: '',
        paymentDateText: '',
      })
    ).toEqual({
      name: null,
      description: null,
      limit: null,
      statementDate: null,
      paymentDate: null,
    });

    expect(
      validateBudgetForm({
        name: '',
        amountText: '0',
        period: 'custom',
        startDate: { year: 2026, month: 12, day: 10 },
        endDate: { year: 2026, month: 12, day: 5 },
      })
    ).toEqual({
      name: 'financeBudgetNameRequired',
      amount: 'financeBudgetAmountRequired',
      endDate: 'financeBudgetEndAfterStart',
    });

    expect(validateCategoryForm({ name: ' ' })).toEqual({
      name: 'financeCategoryNameRequired',
    });
    expect(validateTagForm({ name: '', color: 'not-hex' })).toEqual({
      name: 'financeTagNameRequired',
      color: 'financeInvalidColor',
    });
    expect(validateTagForm({ name: 'Du lịch', color: '#3b82f6' })).toEqual({
      name: null,
      color: null,
    });
  });

  test('validates wallet limits and budgets in EN and VI across VND and USD including pasted and stored amounts', () => {
    for (const decimalSeparator of ['.', ','] as const) {
      const groupingSeparator = decimalSeparator === ',' ? '.' : ',';
      // VND (0 decimals): both 50.000 and 50,000 mean 50000; cents refused
      for (const vndText of ['50.000', '50,000']) {
        expect(parseBudgetAmountInput(vndText, decimalSeparator, 0)).toBe(
          '50000'
        );
        expect(
          validateBudgetForm({
            name: 'Food',
            amountText: vndText,
            period: 'monthly',
            startDate: { year: 2026, month: 12, day: 1 },
            endDate: null,
            decimalSeparator,
            fractionDigits: 0,
          }).amount
        ).toBeNull();
        expect(
          validateWalletForm({
            name: 'Card',
            description: '',
            type: 'CREDIT',
            limitText: vndText,
            statementDateText: '5',
            paymentDateText: '20',
            currencyCode: 'VND',
            decimalSeparator,
            groupingSeparator,
          }).limit
        ).toBeNull();
      }
      expect(parseBudgetAmountInput('100,50', decimalSeparator, 0)).toBeNull();
      expect(parseBudgetAmountInput('100.50', decimalSeparator, 0)).toBeNull();

      // USD (2 decimals): comma and point decimals + pasted grouping in both locales
      for (const [usdText, expected] of [
        ['100.50', '100.50'],
        ['100,50', '100.50'],
        ['1.250,50', '1250.50'],
        ['1,250.50', '1250.50'],
        [toAmountInputText('100.50', decimalSeparator), '100.50'],
      ] as const) {
        expect(parseBudgetAmountInput(usdText, decimalSeparator, 2)).toBe(
          expected
        );
        expect(
          validateBudgetForm({
            name: 'Food',
            amountText: usdText,
            period: 'monthly',
            startDate: { year: 2026, month: 12, day: 1 },
            endDate: null,
            decimalSeparator,
            fractionDigits: 2,
          }).amount
        ).toBeNull();
        expect(
          validateWalletForm({
            name: 'Card',
            description: '',
            type: 'CREDIT',
            limitText: usdText,
            statementDateText: '5',
            paymentDateText: '20',
            currencyCode: 'USD',
            decimalSeparator,
            groupingSeparator,
          }).limit
        ).toBeNull();
      }
    }

    // Ambiguous 1-vs-1000 values are refused in 2-decimal currencies
    expect(parseBudgetAmountInput('1.250', '.', 2)).toBeNull();
    expect(parseBudgetAmountInput('1,000', ',', 2)).toBeNull();
    expect(
      validateWalletForm({
        name: 'Card',
        description: '',
        type: 'CREDIT',
        limitText: '1.250',
        statementDateText: '5',
        paymentDateText: '20',
        currencyCode: 'USD',
        decimalSeparator: '.',
        groupingSeparator: ',',
      }).limit
    ).toBe('financeWalletCreditLimitRequired');
  });
});
