import { describe, expect, it } from 'vitest';
import {
  calculateCustomInvoiceSubtotal,
  normalizeInvoiceStoredAmount,
  resolveCustomInvoicePricing,
  settleInvoiceTotal,
} from './amount';

describe('normalizeInvoiceStoredAmount', () => {
  it('preserves cent-level prices', () => {
    expect(normalizeInvoiceStoredAmount(8.1)).toBe(8.1);
    expect(normalizeInvoiceStoredAmount(10.81)).toBe(10.81);
  });

  it('preserves supported sub-cent precision and removes floating noise', () => {
    expect(normalizeInvoiceStoredAmount(1.2345674)).toBe(1.234567);
    expect(normalizeInvoiceStoredAmount(0.1 + 0.2)).toBe(0.3);
  });

  it('uses operator-entered line prices for a custom-price invoice', () => {
    expect(
      calculateCustomInvoiceSubtotal([
        { price: 120_000, quantity: 1 },
        { price: 10.81, quantity: 2 },
      ])
    ).toBe(120_021.62);
  });

  it('rejects invalid custom prices and quantities', () => {
    expect(() =>
      calculateCustomInvoiceSubtotal([{ price: -1, quantity: 1 }])
    ).toThrow(RangeError);
    expect(() =>
      calculateCustomInvoiceSubtotal([{ price: 1, quantity: 0 }])
    ).toThrow(RangeError);
  });

  it('keeps catalog pricing on the server calculation path', () => {
    expect(
      resolveCustomInvoicePricing({
        priceMode: 'catalog',
        products: [{ price: 80, quantity: 1 }],
      })
    ).toEqual({ ok: true, values: null });
  });

  it('rejects promotions with operator-entered prices', () => {
    expect(
      resolveCustomInvoicePricing({
        priceMode: 'custom',
        products: [{ price: 80, quantity: 1 }],
        promotionId: 'promotion-1',
      })
    ).toEqual({
      message: 'Custom invoice prices cannot be combined with promotions',
      ok: false,
    });
  });
});

describe('settleInvoiceTotal', () => {
  it.each([null, 'VND', 'USD', 'XYZ'])(
    'accepts float noise around the exact total in %s',
    (currency) => {
      expect(settleInvoiceTotal(12.3, 12.1 + 0.2, 'USD')).toEqual({
        rounding: 0,
        total: 12.3,
      });
      expect(settleInvoiceTotal(3, 3.0000000001, currency)).toEqual({
        rounding: 0,
        total: 3,
      });
    }
  );

  it.each([
    [9999, 9999, { rounding: 0, total: 9999 }],
    [9999, 10_000, null],
    [9999, 9000, null],
    [10_000, 10_000, { rounding: 0, total: 10_000 }],
    [10_000, 11_000, null],
    [10_400, 10_000, { rounding: -400, total: 10_000 }],
    [10_400, 11_000, { rounding: 600, total: 11_000 }],
    [10_400, 12_000, null],
    [10_999, 10_000, { rounding: -999, total: 10_000 }],
    [10_999, 11_000, { rounding: 1, total: 11_000 }],
  ])('settles %s VND requested as %s', (calculated, requested, settled) => {
    expect(settleInvoiceTotal(calculated, requested, 'VND')).toEqual(settled);
  });

  it.each([
    ['USD', 19.99, 1000],
    ['USD', 19.99, 0],
    ['USD', 19.99, 20],
    ['USD', 19_990, 20_000],
    ['XYZ', 19_990, 20_000],
    [null, 19_990, 20_000],
  ])('never rounds a %s total of %s to %s', (currency, exact, requested) => {
    expect(settleInvoiceTotal(exact, requested, currency)).toBeNull();
    expect(settleInvoiceTotal(exact, exact, currency)).toEqual({
      rounding: 0,
      total: exact,
    });
  });

  it('charges at the precision of the currency', () => {
    const exact = { rounding: 0, total: 30_000 };
    expect(settleInvoiceTotal(29_999.7, 29_999.7, 'VND')).toEqual(exact);
    expect(settleInvoiceTotal(29_999.7, 30_000, 'VND')).toEqual(exact);
    expect(settleInvoiceTotal(29_999.7, undefined, 'VND')).toEqual(exact);
    expect(settleInvoiceTotal(19.992, undefined, 'USD')?.total).toBe(19.99);
  });

  it('refuses totals that are not a finite amount', () => {
    expect(settleInvoiceTotal(1000, Number.NaN, 'VND')).toBeNull();
    expect(settleInvoiceTotal(-1, -1, 'VND')).toBeNull();
  });
});
