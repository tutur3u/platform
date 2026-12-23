import { describe, expect, it } from 'vitest';
import {
  countInvalidMoneyLoverRows,
  formatMoneyLoverImportPreviewAmount,
  moneyLoverImportPreviewCell,
} from './money-lover-import-dialog-utils';

describe('formatMoneyLoverImportPreviewAmount', () => {
  it('masks import preview amounts when finance numbers are hidden', () => {
    expect(formatMoneyLoverImportPreviewAmount(-125000, 'VND', true)).toBe(
      '•••••'
    );
  });

  it('formats import preview amounts when finance numbers are visible', () => {
    expect(formatMoneyLoverImportPreviewAmount(-125000, 'VND', false)).toMatch(
      /-125.000/
    );
  });
});

describe('moneyLoverImportPreviewCell', () => {
  const row = { amount: '-50000', date: '30/11/2026', wallet: 'Cash' };

  it('formats a row the import route accepts', () => {
    const cell = moneyLoverImportPreviewCell(row, 'VND', false);
    expect(cell).toMatchObject({ invalid: false, isExpense: true });
    expect(cell.text).toMatch(/-50.000/);
  });

  it('shows the currency of the row, not of the workspace', () => {
    expect(
      moneyLoverImportPreviewCell({ ...row, currency: 'USD' }, 'VND', false)
        .text
    ).toBe('-$50,000');
  });

  it.each([
    [{ ...row, amount: '-50,000' }, '-50,000'],
    [{ ...row, amount: '1.234.567' }, '1.234.567'],
    [{ ...row, date: '31/02/2026' }, '-50000'],
    [{ ...row, wallet: '' }, '-50000'],
  ])('marks a row the route rejects as invalid: %j', (input, text) => {
    expect(moneyLoverImportPreviewCell(input, 'VND', false)).toEqual({
      invalid: true,
      isExpense: false,
      text,
    });
  });

  it('keeps hidden numbers masked for invalid rows', () => {
    expect(
      moneyLoverImportPreviewCell({ ...row, amount: '-50,000' }, 'VND', true)
        .text
    ).toBe('•••••');
  });
});

describe('countInvalidMoneyLoverRows', () => {
  it('counts every rejected row, including rows past the preview', () => {
    const valid = { amount: '-50000', date: '30/11/2026', wallet: 'Cash' };
    expect(countInvalidMoneyLoverRows([])).toBe(0);
    expect(
      countInvalidMoneyLoverRows([
        ...Array.from({ length: 6 }, () => valid),
        { ...valid, amount: '-50,000' },
        { ...valid, wallet: '' },
      ])
    ).toBe(2);
  });
});
