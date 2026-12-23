import { describe, expect, it } from 'vitest';
import { buildExportSheets } from '../export-sheets';
import {
  calculateExportSummary,
  type TransactionExportRow,
} from '../export-utils';

describe('calculateExportSummary', () => {
  const createRow = (
    overrides: Partial<TransactionExportRow> = {}
  ): TransactionExportRow => ({
    amount: 100,
    description: 'Test transaction',
    category: 'Test Category',
    transaction_type: 'expense',
    wallet: 'Test Wallet',
    tags: null,
    taken_at: '2024-01-15',
    created_at: '2024-01-15',
    report_opt_in: true,
    creator_name: 'John Doe',
    creator_email: 'john@example.com',
    invoice_for_name: null,
    invoice_for_email: null,
    currency: 'VND',
    ...overrides,
  });

  it('should calculate totals for expenses only', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 100, transaction_type: 'expense' }),
      createRow({ amount: 200, transaction_type: 'expense' }),
      createRow({ amount: 50, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(3);
    expect(summary.totals[0]?.totalExpense).toBe(350);
    expect(summary.totals[0]?.totalIncome).toBe(0);
    expect(summary.totals[0]?.netTotal).toBe(-350);
    expect(summary.hasRedactedAmounts).toBe(false);
  });

  it('should calculate totals for income only', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 500, transaction_type: 'income' }),
      createRow({ amount: 300, transaction_type: 'income' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(2);
    expect(summary.totals[0]?.totalExpense).toBe(0);
    expect(summary.totals[0]?.totalIncome).toBe(800);
    expect(summary.totals[0]?.netTotal).toBe(800);
    expect(summary.hasRedactedAmounts).toBe(false);
  });

  it('should calculate totals for mixed transactions', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 1000, transaction_type: 'income' }),
      createRow({ amount: 200, transaction_type: 'expense' }),
      createRow({ amount: 500, transaction_type: 'income' }),
      createRow({ amount: 300, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(4);
    expect(summary.totals[0]?.totalIncome).toBe(1500);
    expect(summary.totals[0]?.totalExpense).toBe(500);
    expect(summary.totals[0]?.netTotal).toBe(1000);
    expect(summary.hasRedactedAmounts).toBe(false);
  });

  it('should handle negative expense amounts (database format)', () => {
    // Database stores expenses as negative values
    const data: TransactionExportRow[] = [
      createRow({ amount: 1000, transaction_type: 'income' }),
      createRow({ amount: -200, transaction_type: 'expense' }),
      createRow({ amount: -300, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(3);
    expect(summary.totals[0]?.totalIncome).toBe(1000);
    // Math.abs is used for expenses, so -200 and -300 become 200 and 300
    expect(summary.totals[0]?.totalExpense).toBe(500);
    expect(summary.totals[0]?.netTotal).toBe(500);
    expect(summary.hasRedactedAmounts).toBe(false);
  });

  it('should detect redacted amounts (null amounts)', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 100, transaction_type: 'income' }),
      createRow({ amount: null, transaction_type: 'expense' }),
      createRow({ amount: 50, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(3);
    expect(summary.totals[0]?.totalIncome).toBe(100);
    expect(summary.totals[0]?.totalExpense).toBe(50);
    expect(summary.totals[0]?.netTotal).toBe(50);
    expect(summary.hasRedactedAmounts).toBe(true);
  });

  it('should handle empty data', () => {
    expect(calculateExportSummary([])).toEqual({
      hasRedactedAmounts: false,
      totals: [],
      totalTransactions: 0,
      transferCount: 0,
    });
  });

  it('should skip transactions with null transaction_type', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 100, transaction_type: 'income' }),
      createRow({ amount: 50, transaction_type: null }),
      createRow({ amount: 30, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(3);
    expect(summary.totals[0]?.totalIncome).toBe(100);
    expect(summary.totals[0]?.totalExpense).toBe(30);
    expect(summary.totals[0]?.netTotal).toBe(70);
    expect(summary.hasRedactedAmounts).toBe(false);
  });

  it('should handle all redacted amounts', () => {
    const summary = calculateExportSummary([
      createRow({ amount: null, transaction_type: 'income' }),
      createRow({ amount: null, transaction_type: null }),
    ]);

    expect(summary.totalTransactions).toBe(2);
    expect(summary.totals).toEqual([]);
    expect(summary.hasRedactedAmounts).toBe(true);
  });

  it('leaves transfers out of income and spending', () => {
    const summary = calculateExportSummary([
      createRow({ amount: 1000, transaction_type: 'income' }),
      createRow({ amount: -300, transaction_type: 'expense' }),
      createRow({ amount: -5000, transaction_type: 'transfer' }),
      createRow({ amount: 5000, transaction_type: 'transfer' }),
      createRow({ amount: null, transaction_type: 'transfer' }),
    ]);

    expect(summary).toEqual({
      hasRedactedAmounts: false,
      totals: [
        {
          currency: 'VND',
          netTotal: 700,
          totalExpense: 300,
          totalIncome: 1000,
        },
      ],
      totalTransactions: 5,
      transferCount: 3,
    });
  });

  it('never adds two currencies together', () => {
    const summary = calculateExportSummary([
      createRow({ amount: 50_000, transaction_type: 'income' }),
      createRow({ amount: 2, currency: 'USD', transaction_type: 'income' }),
    ]);

    expect(
      summary.totals.map(({ currency, netTotal }) => [currency, netTotal])
    ).toEqual([
      ['USD', 2],
      ['VND', 50_000],
    ]);
  });

  it('should handle zero amounts correctly', () => {
    const data: TransactionExportRow[] = [
      createRow({ amount: 0, transaction_type: 'income' }),
      createRow({ amount: 0, transaction_type: 'expense' }),
    ];

    const summary = calculateExportSummary(data);

    expect(summary.totalTransactions).toBe(2);
    expect(summary.totals[0]?.totalIncome).toBe(0);
    expect(summary.totals[0]?.totalExpense).toBe(0);
    expect(summary.totals[0]?.netTotal).toBe(0);
    expect(summary.hasRedactedAmounts).toBe(false);
  });
});

describe('buildExportSheets', () => {
  const labels = {
    netTotal: 'Net',
    redactedNote: 'Hidden',
    summary: 'Summary',
    totalExpenses: 'Expenses',
    totalIncome: 'Income',
    totalTransactions: 'Transactions',
    transfers: 'Transfers',
  };
  const row = (
    amount: number,
    transaction_type: TransactionExportRow['transaction_type'],
    currency = 'VND'
  ) =>
    ({
      amount,
      currency,
      description: `${amount}`,
      transaction_type,
    }) as TransactionExportRow;

  it('puts transfers on their own sheet, so the first adds up', () => {
    const { summaryRow, transactions, transfers } = buildExportSheets(
      [row(100, 'income'), row(-70, 'transfer'), row(-30, 'expense')],
      labels
    );

    expect(transactions.slice(1, 3).map(([amount]) => amount)).toEqual([
      100, -30,
    ]);
    expect(transactions[summaryRow]).toEqual(['Summary']);
    expect(transactions.slice(summaryRow + 1)).toEqual([
      ['Transactions', 3],
      ['Transfers', 1],
      ['Income (VND)', 100],
      ['Expenses (VND)', 30],
      ['Net (VND)', 70],
    ]);
    expect(transfers?.slice(1).map(([amount]) => amount)).toEqual([-70]);
  });

  it('has no transfer sheet or line without transfers', () => {
    const { transactions, transfers } = buildExportSheets(
      [row(2, 'income', 'USD')],
      labels
    );

    expect(transfers).toBeNull();
    expect(transactions.flat()).not.toContain('Transfers');
    expect(transactions[0]?.at(-1)).toBe('currency');
    expect(transactions[1]?.at(-1)).toBe('USD');
  });
});
