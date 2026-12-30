import { getFinancePeriod } from '../../logic/finance/periods';
import type {
  ExchangeRate,
  FinanceTransaction,
} from '../../logic/finance/types';
import {
  buildFinanceWalletReport,
  canAdvanceReportPeriod,
} from './financeReportLogic';
import {
  isValidMoneyLoverDate,
  MONEY_LOVER_MAX_BYTES,
  parseImportedMoneyAmount,
  parseMoneyLoverImport,
  resolveSavedRowNumbers,
  toMoneyLoverApiRow,
} from './moneyLoverImportLogic';
import type { FinanceExportRow, FinanceReportWallet } from './reportTypes';
import {
  buildTransactionsCsv,
  FinanceExportError,
  formatExportCsvCell,
  getExportRefusalReason,
  prepareExportCsvFile,
  TRANSACTION_EXPORT_MAX_BYTES,
} from './transactionExportLogic';

function makeTx(
  overrides: Partial<FinanceTransaction> & { id: string }
): FinanceTransaction {
  return {
    amount: '0',
    reportAmount: null,
    reportCurrency: null,
    description: null,
    categoryId: null,
    walletId: 'w-usd',
    takenAt: '2026-11-10T10:00:00.000Z',
    createdAt: '2026-11-10T10:00:00.000Z',
    categoryName: null,
    categoryIcon: null,
    categoryColor: null,
    walletName: 'Cash',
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

describe('buildFinanceWalletReport', () => {
  const period = getFinancePeriod(
    'month',
    new Date('2026-11-10T12:00:00.000Z'),
    'UTC'
  );
  const usdWallet: FinanceReportWallet = {
    id: 'w-usd',
    name: 'USD Cash',
    currency: 'USD',
    reportOptIn: true,
  };
  const vndWallet: FinanceReportWallet = {
    id: 'w-vnd',
    name: 'VND Cash',
    currency: 'VND',
    reportOptIn: true,
  };
  const plnWallet: FinanceReportWallet = {
    id: 'w-pln',
    name: 'PLN Card',
    currency: 'PLN',
    reportOptIn: true,
  };
  const optedOutWallet: FinanceReportWallet = {
    id: 'w-excluded',
    name: 'Hidden Vault',
    currency: 'VND',
    reportOptIn: false,
  };

  test('sums exact minor units without floating-point drift and filters ineligible rows', () => {
    const result = buildFinanceWalletReport({
      period,
      selectedWallet: usdWallet,
      reportWallets: [usdWallet],
      workspaceCurrency: 'USD',
      exchangeRates: [],
      timeZone: 'UTC',
      transactions: [
        makeTx({
          id: 'inc-1',
          amount: '0.10',
          categoryId: 'c-inc',
          categoryName: 'Bonus',
        }),
        makeTx({
          id: 'inc-2',
          amount: '0.20',
          categoryId: 'c-inc',
          categoryName: 'Bonus',
        }),
        makeTx({
          id: 'exp-1',
          amount: '-20.05',
          categoryId: 'c-food',
          categoryName: 'Food',
        }),
        makeTx({
          id: 'exp-2',
          amount: '-5.10',
          categoryId: 'c-food',
          categoryName: 'Food',
        }),
        makeTx({ id: 'opt-out', amount: '300.00', reportOptIn: false }),
        makeTx({ id: 'redacted', amount: null }),
        makeTx({
          id: 'transfer',
          amount: '-100.00',
          transfer: {
            linkedTransactionId: 't-2',
            linkedWalletId: 'w-vnd',
            linkedWalletName: 'VND Cash',
            linkedWalletCurrency: 'VND',
            linkedAmount: '2500000',
            isOrigin: true,
            isSynthetic: false,
          },
        }),
        makeTx({
          id: 'outside',
          amount: '200.00',
          takenAt: '2026-10-10T10:00:00.000Z',
        }),
      ],
    });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.report.income).toBe('0.30');
    expect(result.report.expense).toBe('25.15');
    expect(result.report.net).toBe('-24.85');
    expect(result.report.incomeMinor).toBe(30n);
    expect(result.report.expenseMinor).toBe(2515n);
    expect(result.report.expenseCategories).toEqual([
      {
        id: 'c-food',
        name: 'Food',
        currency: 'USD',
        amount: '25.15',
        minor: 2515n,
      },
    ]);
    expect(
      result.report.movement[result.report.movement.length - 1]?.value
    ).toBe('-24.85');
  });

  test('single-wallet report never mixes another currency and reports excluded amounts', () => {
    const result = buildFinanceWalletReport({
      period,
      selectedWallet: usdWallet,
      reportWallets: [usdWallet],
      workspaceCurrency: 'USD',
      exchangeRates: [],
      timeZone: 'UTC',
      transactions: [
        makeTx({ id: 'a', amount: '100.00', walletCurrency: 'USD' }),
        makeTx({ id: 'b', amount: '50000', walletCurrency: 'VND' }),
      ],
    });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.report.income).toBe('100.00');
    expect(result.report.excludedOtherCurrencyCount).toBe(1);
    expect(result.report.excludedOtherCurrencyCurrencies).toEqual(['VND']);
  });

  test('all-wallets report converts via USD-pivoted rates and fails cleanly when rates are missing', () => {
    const transactions = [
      makeTx({
        id: 'a',
        walletId: 'w-vnd',
        walletCurrency: 'VND',
        amount: '50000',
      }),
      makeTx({
        id: 'b',
        walletId: 'w-pln',
        walletCurrency: 'PLN',
        amount: '-10',
      }),
      makeTx({
        id: 'c',
        walletId: 'w-excluded',
        walletCurrency: 'VND',
        amount: '-5000',
      }),
    ];

    const missing = buildFinanceWalletReport({
      period,
      selectedWallet: null,
      reportWallets: [vndWallet, plnWallet, optedOutWallet],
      workspaceCurrency: 'VND',
      exchangeRates: [],
      timeZone: 'UTC',
      transactions,
    });
    expect(missing).toEqual({
      kind: 'missing-rates',
      missingCurrencies: ['PLN'],
      excludedCount: 1,
    });

    const rates: ExchangeRate[] = [
      {
        baseCurrency: 'USD',
        targetCurrency: 'VND',
        rate: '27000',
        date: '2026-11-20',
      },
      {
        baseCurrency: 'USD',
        targetCurrency: 'PLN',
        rate: '4',
        date: '2026-11-20',
      },
    ];
    const ready = buildFinanceWalletReport({
      period,
      selectedWallet: null,
      reportWallets: [vndWallet, plnWallet, optedOutWallet],
      workspaceCurrency: 'VND',
      exchangeRates: rates,
      timeZone: 'UTC',
      transactions,
    });

    expect(ready.kind).toBe('ready');
    if (ready.kind !== 'ready') return;
    expect(ready.report.converted).toBe(true);
    expect(ready.report.currency).toBe('VND');
    expect(ready.report.income).toBe('50000');
    expect(ready.report.expense).toBe('67500');
    expect(ready.report.net).toBe('-17500');
  });

  test('all-wallets report preserves server reportCurrency and historical reportAmount', () => {
    const transactions = [
      makeTx({
        id: 'usd',
        walletId: 'w-usd',
        walletCurrency: 'USD',
        amount: '5',
        reportAmount: '5',
        reportCurrency: 'USD',
      }),
      makeTx({
        id: 'vnd',
        walletId: 'w-vnd',
        walletCurrency: 'VND',
        amount: '-50000',
        reportAmount: '-2',
        reportCurrency: 'USD',
      }),
    ];

    const ready = buildFinanceWalletReport({
      period,
      selectedWallet: null,
      reportWallets: [usdWallet, vndWallet],
      workspaceCurrency: 'VND',
      exchangeRates: [
        {
          baseCurrency: 'USD',
          targetCurrency: 'VND',
          rate: '27000',
          date: '2026-11-20',
        },
      ],
      timeZone: 'UTC',
      transactions,
    });

    expect(ready.kind).toBe('ready');
    if (ready.kind !== 'ready') return;
    expect(ready.report.currency).toBe('USD');
    expect(ready.report.converted).toBe(true);
    expect(ready.report.income).toBe('5.00');
    expect(ready.report.expense).toBe('2.00');
  });

  test('disables advancing past the period containing now', () => {
    const now = new Date('2026-11-15T00:00:00.000Z');
    const currentMonth = getFinancePeriod('month', now, 'UTC');
    const previousMonth = getFinancePeriod(
      'month',
      new Date('2026-10-15T00:00:00.000Z'),
      'UTC'
    );
    expect(canAdvanceReportPeriod(currentMonth, now, 'UTC')).toBe(false);
    expect(canAdvanceReportPeriod(previousMonth, now, 'UTC')).toBe(true);
  });
});

describe('transactionExportLogic', () => {
  test('neutralizes text cells starting with =, +, -, @ while keeping numeric negative amounts unprefixed', () => {
    expect(formatExportCsvCell('=SUM(A1:A2)')).toBe(`"'=SUM(A1:A2)"`);
    expect(formatExportCsvCell(' =1+1')).toBe(`"' =1+1"`);
    expect(formatExportCsvCell('+1234')).toBe(`"'+1234"`);
    expect(formatExportCsvCell('-100 note')).toBe(`"'-100 note"`);
    expect(formatExportCsvCell('@cmd')).toBe(`"'@cmd"`);
    expect(formatExportCsvCell('Rent, "November"')).toBe(
      '"Rent, ""November"""'
    );

    expect(formatExportCsvCell(-34.5, { isNumeric: true })).toBe('"-34.5"');
    expect(formatExportCsvCell('-34.50', { isNumeric: true })).toBe('"-34.50"');
    expect(formatExportCsvCell('=1+1', { isNumeric: true })).toBe(`"'=1+1"`);
  });

  test('builds 14-column CSV without BOM and adds UTF-8 BOM only when preparing file to share', () => {
    const rows: FinanceExportRow[] = [
      {
        taken_at: '2026-11-10',
        amount: '-42.5',
        transaction_type: 'expense',
        description: '=SUM(A1:A2)',
        wallet: 'Cash',
        category: 'Food',
        currency: 'USD',
      },
      {
        taken_at: '2026-11-11',
        amount: 100,
        transaction_type: 'income',
        description: '-100 note',
        wallet: 'Cash',
        category: 'Refund',
        currency: 'USD',
      },
    ];
    const csv = buildTransactionsCsv(rows);
    expect(csv).not.toBeNull();
    expect(csv!.startsWith('\uFEFF')).toBe(false);
    expect(csv!.split('\n')[0]).toBe(
      'taken_at,amount,transaction_type,description,wallet,category,tags,report_opt_in,created_at,creator_name,creator_email,invoice_for_name,invoice_for_email,currency'
    );
    expect(csv).toContain('"-42.5"');
    expect(csv).not.toContain(`"'-42.5"`);
    expect(csv).toContain(`"'=SUM(A1:A2)"`);
    expect(csv).toContain(`"'-100 note"`);

    const file = prepareExportCsvFile(csv!, rows.length);
    expect(file.fileName).toBe('transactions.csv');
    expect(file.mimeType).toBe('text/csv');
    expect(file.contentWithBom.startsWith('\uFEFF')).toBe(true);
    expect(file.rowCount).toBe(2);
  });

  test('refuses transfer-only and missing workspace currency exports and enforces 10 MB cap', () => {
    expect(getExportRefusalReason({ filterKind: 'transfer' })).toBe(
      'transfer-unsupported'
    );
    expect(getExportRefusalReason({ hasWorkspaceCurrency: false })).toBe(
      'currency-required'
    );
    expect(
      getExportRefusalReason({
        filterKind: 'expense',
        hasWorkspaceCurrency: true,
      })
    ).toBeNull();

    const giantNote = 'x'.repeat(TRANSACTION_EXPORT_MAX_BYTES + 10);
    expect(() =>
      buildTransactionsCsv([{ amount: '10', description: giantNote }])
    ).toThrow(FinanceExportError);
  });
});

describe('moneyLoverImportLogic', () => {
  test('parses comma and dot decimals through the shared exact parser and rejects excess precision', () => {
    expect(parseImportedMoneyAmount('100.50', 'USD')).toEqual({
      minor: 10050n,
      canonical: '100.5',
    });
    expect(parseImportedMoneyAmount('100,50', 'USD')).toEqual({
      minor: 10050n,
      canonical: '100.5',
    });
    expect(parseImportedMoneyAmount('-15,5', 'USD')).toEqual({
      minor: -1550n,
      canonical: '-15.5',
    });
    expect(parseImportedMoneyAmount('1,250.50', 'USD')).toEqual({
      minor: 125050n,
      canonical: '1250.5',
    });
    expect(parseImportedMoneyAmount('1.250,50', 'USD')).toEqual({
      minor: 125050n,
      canonical: '1250.5',
    });
    expect(parseImportedMoneyAmount('100.5', 'VND')).toBeNull();
    expect(parseImportedMoneyAmount('50000', 'VND')?.canonical).toBe('50000');
    expect(parseImportedMoneyAmount('1.000.000', 'VND')?.canonical).toBe(
      '1000000'
    );
    // VND has 0 decimals so both 50.000 and 50,000 agree across EN and VI.
    expect(parseImportedMoneyAmount('50.000', 'VND')?.canonical).toBe('50000');
    expect(parseImportedMoneyAmount('-50,000', 'VND')?.canonical).toBe(
      '-50000'
    );
    // Ambiguous 1-vs-1,000 amounts in currencies with decimals are refused, never guessed.
    expect(parseImportedMoneyAmount('1.000', 'USD')).toBeNull();
    expect(parseImportedMoneyAmount('1,000', 'USD')).toBeNull();
    expect(parseImportedMoneyAmount('1,000', 'KWD')).toBeNull();
    expect(parseImportedMoneyAmount('1.000', 'KWD')).toBeNull();
    expect(parseImportedMoneyAmount('0.125', 'KWD')).toEqual({
      minor: 125n,
      canonical: '0.125',
    });
    expect(parseImportedMoneyAmount('0.000', 'USD')).toEqual({
      minor: 0n,
      canonical: '0',
    });
    expect(parseImportedMoneyAmount('9007199254740992', 'VND')).toBeNull();
    expect(parseImportedMoneyAmount('10+5', 'USD')).toBeNull();
    expect(parseImportedMoneyAmount('=1+1', 'USD')).toBeNull();
  });

  test('refuses unsupported currencies and strips BigInt/rowNumber in toMoneyLoverApiRow', () => {
    const badCurrencyContent =
      'id\tdate\tcategory\tamount\tcurrency\tnote\twallet\n' +
      '1\t10/11/2026\tFood\t-10\tZZZ\t\tCash\n';
    const badCurrency = parseMoneyLoverImport(badCurrencyContent, '\t');
    expect(badCurrency.invalidRows).toEqual([
      { rowNumber: 2, reason: 'currency' },
    ]);
    expect(badCurrency.validRows).toHaveLength(0);

    const goodContent =
      'id\tdate\tcategory\tamount\tcurrency\tnote\twallet\n' +
      '1\t10/11/2026\tFood\t0.000\tUSD\tZero\tCash\n';
    const good = parseMoneyLoverImport(goodContent, '\t');
    expect(good.invalidRows).toHaveLength(0);
    expect(good.validRows).toHaveLength(1);
    const apiRow = toMoneyLoverApiRow(good.validRows[0]!);
    expect(Object.keys(apiRow).sort()).toEqual([
      'amount',
      'category',
      'currency',
      'date',
      'id',
      'note',
      'wallet',
    ]);
    expect(() => JSON.stringify([apiRow])).not.toThrow();
    expect(apiRow.amount).toBe('0');
  });

  test('reads escaped quotes and multiline notes and rejects rollover dates like 31/02/2026', () => {
    expect(isValidMoneyLoverDate('31/02/2026')).toBe(false);
    expect(isValidMoneyLoverDate('28/02/2026')).toBe(true);

    const content =
      '\uFEFFid,date,category,amount,currency,note,wallet\r\n' +
      '1,10/11/2026,Groceries,"-15,5",USD,"First, then ""second""\nline",Cash\r\n' +
      '2,31/02/2026,Groceries,-10,USD,,Cash\r\n';
    const result = parseMoneyLoverImport(content, ',');

    expect(result.fileError).toBeNull();
    expect(result.validRows).toHaveLength(1);
    expect(result.validRows[0]?.amount).toBe('-15.5');
    expect(result.validRows[0]?.note).toBe('First, then "second"\nline');
    expect(result.invalidRows).toEqual([{ rowNumber: 4, reason: 'date' }]);
  });

  test('detects wallet mismatch, enforces 5 MB limit, and resolves saved row numbers on partial failure', () => {
    const oversized = parseMoneyLoverImport('a', '\t', {
      byteLength: MONEY_LOVER_MAX_BYTES + 1,
    });
    expect(oversized.fileError).toBe('too-large');

    const content =
      'id\tdate\tcategory\tamount\tcurrency\tnote\twallet\n' +
      '1\t10/11/2026\tFood\t-10\tUSD\t\tCash\n';
    const mismatch = parseMoneyLoverImport(content, '\t', {
      wallets: [{ id: 'w1', name: 'Cash', currency: 'VND' }],
    });
    expect(mismatch.hasWalletMismatch).toBe(true);
    expect(mismatch.invalidRows).toEqual([
      { rowNumber: 2, reason: 'wallet-mismatch' },
    ]);

    const rows = [
      {
        rowNumber: 2,
        id: '1',
        date: '10/11/2026',
        category: 'Food',
        amount: '-10',
        minor: -1000n,
        currency: 'USD',
        note: '',
        wallet: 'Cash',
      },
      {
        rowNumber: 3,
        id: '2',
        date: '11/11/2026',
        category: 'Rent',
        amount: '-500',
        minor: -50000n,
        currency: 'USD',
        note: '',
        wallet: 'Cash',
      },
    ];
    expect(
      resolveSavedRowNumbers(rows, {
        imported: 1,
        total: 2,
        errors: 1,
        failedRows: [{ rowNumber: 3, reason: 'Duplicate' }],
      })
    ).toEqual([2]);
  });
});
