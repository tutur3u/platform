import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import { describe, expect, it } from 'vitest';
import {
  rowsReportCurrency,
  serverTotalsCurrency,
  sumTransactionFlows,
} from './transaction-flows';

const rates = [
  {
    base_currency: 'USD',
    date: '2026-06-11',
    rate: 25_000,
    target_currency: 'VND',
  },
];

const row = (amount: number | null, extra: Partial<Transaction> = {}) =>
  ({
    amount,
    id: String(amount),
    wallet_currency: 'VND',
    ...extra,
  }) as Transaction;

const transfer = {
  is_origin: true,
  linked_transaction_id: 'other',
  linked_wallet_id: 'wallet-2',
  linked_wallet_name: 'Savings',
} satisfies Transaction['transfer'];

describe('sumTransactionFlows', () => {
  it('leaves out money moved between wallets', () => {
    expect(
      sumTransactionFlows(
        [row(1_000_000), row(-100_000), row(-10_000_000, { transfer })],
        'VND',
        rates
      )
    ).toEqual({
      hasRedactedAmounts: false,
      netTotal: 900_000,
      totalExpense: -100_000,
      totalIncome: 1_000_000,
    });
  });

  it('converts another currency before adding, and says so', () => {
    expect(
      sumTransactionFlows(
        [row(1_000_000), row(100, { wallet_currency: 'USD' })],
        'VND',
        rates
      )
    ).toMatchObject({ hasRedactedAmounts: true, totalIncome: 3_500_000 });
  });

  it('uses the day rate of the server over the latest one', () => {
    const dollars = (report_amount: number | null) =>
      row(100, {
        report_amount,
        report_currency: 'VND',
        wallet_currency: 'USD',
      });

    expect(
      sumTransactionFlows([dollars(2_400_000), dollars(null)], 'VND', rates)
    ).toMatchObject({ hasRedactedAmounts: true, totalIncome: 2_400_000 });
    expect(sumTransactionFlows([dollars(1)], 'USD', rates)).toMatchObject({
      hasRedactedAmounts: false,
      totalIncome: 100,
    });
  });

  it('never adds an amount without a rate as if it were the same currency', () => {
    expect(
      sumTransactionFlows(
        [row(-5), row(-100, { wallet_currency: 'EUR' })],
        'VND',
        rates
      )
    ).toMatchObject({ hasRedactedAmounts: true, totalExpense: -5 });
  });

  it('marks totals that miss a hidden amount', () => {
    expect(
      sumTransactionFlows(
        [row(-5), row(null, { is_amount_confidential: true })],
        'VND',
        rates
      )
    ).toMatchObject({ hasRedactedAmounts: true, netTotal: -5 });
  });
});

describe('rowsReportCurrency', () => {
  it('names the currency of the server, or none', () => {
    expect(rowsReportCurrency([row(1, { report_currency: 'usd' })])).toBe(
      'USD'
    );
    expect(rowsReportCurrency([row(1)])).toBeUndefined();
    expect(rowsReportCurrency([])).toBeUndefined();
  });
});

describe('serverTotalsCurrency', () => {
  const dollars = row(2, { wallet_currency: 'USD' });

  it('keeps the currency the server added up in', () => {
    expect(serverTotalsCurrency({ currency: 'usd' }, [dollars], 'VND')).toBe(
      'USD'
    );
  });

  it('trusts unnamed totals only while every row has the shown currency', () => {
    expect(serverTotalsCurrency({}, [row(5)], 'VND')).toBe('VND');
    expect(serverTotalsCurrency({}, [row(5), dollars], 'VND')).toBeUndefined();
  });

  it('has no currency without server totals', () => {
    expect(serverTotalsCurrency(undefined, [row(5)], 'VND')).toBeUndefined();
  });
});
