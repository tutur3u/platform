import { describe, expect, it } from 'vitest';
import { convertCurrency, type ExchangeRate } from '../exchange-rates';

const rate = (target_currency: string, value: number): ExchangeRate => ({
  base_currency: 'USD',
  target_currency,
  rate: value,
  date: '2026-11-30',
});

describe('convertCurrency', () => {
  const rates = [rate('VND', 25_000), rate('EUR', 0.8), rate('jpy', 150)];

  it('crosses through USD in both directions with case-insensitive codes', () => {
    expect(convertCurrency(10, 'usd', 'VND', rates)).toBe(250_000);
    expect(convertCurrency(250_000, 'VND', 'USD', rates)).toBe(10);
    expect(convertCurrency(8, 'EUR', 'vnd', rates)).toBeCloseTo(250_000, 6);
    expect(convertCurrency(-1_500, 'JPY', 'USD', rates)).toBe(-10);
    expect(convertCurrency(42, 'VND', 'vnd', [])).toBe(42);
    expect(
      convertCurrency(10, 'USD', 'VND', [
        { ...rate('VND', 0), rate: '25000.5' as unknown as number },
      ])
    ).toBe(250_005);
  });

  it.each([
    ['a missing target rate', [rate('EUR', 0.8)]],
    ['a zero target rate', [rate('VND', 0)]],
    ['a negative target rate', [rate('VND', -25_000)]],
    ['a non-finite target rate', [rate('VND', Number.POSITIVE_INFINITY)]],
  ])('reports %s as unconvertible', (_label, table) => {
    expect(convertCurrency(10, 'USD', 'VND', table)).toBeNull();
    expect(convertCurrency(250_000, 'VND', 'USD', table)).toBeNull();
  });

  it('ignores rates quoted against a base other than USD', () => {
    expect(
      convertCurrency(10, 'USD', 'VND', [
        { ...rate('VND', 27_000), base_currency: 'EUR' },
      ])
    ).toBeNull();
  });

  it('uses the first matching row and never falls back to a later one', () => {
    expect(
      convertCurrency(10, 'USD', 'VND', [rate('VND', 25_000), rate('VND', 1)])
    ).toBe(250_000);
    expect(
      convertCurrency(10, 'USD', 'VND', [rate('VND', 0), rate('VND', 25_000)])
    ).toBeNull();
    expect(
      convertCurrency(10, 'USD', 'VND', [
        rate('VND', Number.NaN),
        rate('VND', 25_000),
      ])
    ).toBeNull();
  });
});
