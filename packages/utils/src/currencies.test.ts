import { describe, expect, it } from 'vitest';
import {
  getCurrencyConfig,
  getCurrencyLocale,
  isSupportedCurrency,
  isWholeUnitCurrency,
  resolveSupportedCurrency,
  SUPPORTED_CURRENCIES,
} from './currencies';

describe('resolveSupportedCurrency', () => {
  it('normalizes supported currency codes', () => {
    expect(resolveSupportedCurrency(' sgd ')).toBe('SGD');
    expect(resolveSupportedCurrency('eur')).toBe('EUR');
  });

  it('uses a supported fallback for missing or unsupported values', () => {
    expect(resolveSupportedCurrency(undefined, 'VND')).toBe('VND');
    expect(resolveSupportedCurrency(null, 'EUR')).toBe('EUR');
    expect(resolveSupportedCurrency('XYZ', 'SGD')).toBe('SGD');
  });

  it('falls back to USD when the fallback is unsupported', () => {
    expect(resolveSupportedCurrency('', 'XYZ')).toBe('USD');
    expect(resolveSupportedCurrency('ZZZ', 'XYZ')).toBe('USD');
  });
});

describe('currency lookup normalization', () => {
  it('trims currency codes before support and locale checks', () => {
    expect(isSupportedCurrency(' vnd ')).toBe(true);
    expect(getCurrencyLocale(' php ')).toBe('en-PH');
    expect(getCurrencyConfig(' eur ')?.code).toBe('EUR');
  });
});

describe('isWholeUnitCurrency', () => {
  it('accepts only the supported currencies without cents', () => {
    const whole = SUPPORTED_CURRENCIES.map((c) => c.code).filter(
      isWholeUnitCurrency
    );
    expect(whole).toEqual(['JPY', 'KRW', 'VND']);
    expect(isWholeUnitCurrency(' vnd ')).toBe(true);
  });

  it('does not accept a currency it does not know', () => {
    for (const code of ['', 'XYZ', 'BHD']) {
      expect(isWholeUnitCurrency(code), code).toBe(false);
    }
  });
});
