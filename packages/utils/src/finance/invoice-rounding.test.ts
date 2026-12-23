import { describe, expect, it } from 'vitest';
import { exactInvoiceTotal, invoiceRoundingChoices } from './invoice-rounding';

describe('invoice rounding', () => {
  it.each([
    [9999, null],
    [10_000, { down: 10_000, up: 10_000 }],
    [10_400, { down: 10_000, up: 11_000 }],
    [10_999, { down: 10_000, up: 11_000 }],
  ])('offers %s VND the choices %o', (total, choices) => {
    expect(invoiceRoundingChoices(total, 'VND')).toEqual(choices);
  });

  it.each([
    ['USD', 19.99],
    ['USD', 19_990],
    ['JPY', 19_990],
    ['XYZ', 19_990],
    ['', 19_990],
    [null, 19_990],
    [undefined, 19_990],
  ])('keeps a %s total of %s exact', (currency, total) => {
    expect(invoiceRoundingChoices(total, currency)).toBeNull();
  });

  it('works out the exact total at the precision of the currency', () => {
    expect(exactInvoiceTotal(19.992, 'USD')).toBe(19.99);
    expect(exactInvoiceTotal(29_999.7, 'VND')).toBe(30_000);
    expect(exactInvoiceTotal(0.1 + 0.2, null)).toBe(0.3);
    expect(exactInvoiceTotal(1.2345674, 'XYZ')).toBe(1.234567);
  });
});
