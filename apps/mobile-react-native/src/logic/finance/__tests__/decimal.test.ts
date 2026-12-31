import {
  containsAmountOperator,
  convertCurrencyDecimal,
  convertCurrencyToMinor,
  currencyFractionDigits,
  evaluateAmountExpression,
  minorToDecimalString,
  minorToTrimmedDecimalString,
  normalizeAmountInput,
  parseAmountInputToMinor,
  parseDecimalToMinor,
  sumDecimalStrings,
} from '../decimal';
import type { ExchangeRate } from '../types';

const SAMPLE_RATES: readonly ExchangeRate[] = [
  {
    baseCurrency: 'USD',
    targetCurrency: 'VND',
    rate: '25000',
    date: '2026-12-25',
  },
  {
    baseCurrency: 'USD',
    targetCurrency: 'EUR',
    rate: '0.8',
    date: '2026-12-25',
  },
  {
    baseCurrency: 'USD',
    targetCurrency: 'KWD',
    rate: '0.305',
    date: '2026-12-25',
  },
  {
    baseCurrency: 'USD',
    targetCurrency: 'JPY',
    rate: '150',
    date: '2026-12-25',
  },
];

describe('finance/decimal', () => {
  test('returns exact fraction digits for 0, 2, and 3 decimal currencies', () => {
    expect(currencyFractionDigits('VND')).toBe(0);
    expect(currencyFractionDigits('jpy')).toBe(0);
    expect(currencyFractionDigits('USD')).toBe(2);
    expect(currencyFractionDigits('EUR')).toBe(2);
    expect(currencyFractionDigits('KWD')).toBe(3);
    expect(currencyFractionDigits('bhd')).toBe(3);
    expect(currencyFractionDigits('OMR')).toBe(3);
    expect(currencyFractionDigits('')).toBe(2);
  });

  test('sums decimal strings using BigInt without IEEE-754 float drift or precision loss', () => {
    expect(sumDecimalStrings(['0.1', '0.2'], 2)).toBe('0.30');
    expect(sumDecimalStrings(['0.10', '0.20', '-0.30'], 2)).toBe('0.00');
    expect(sumDecimalStrings(['999999999999999999.99', '0.01'], 2)).toBe(
      '1000000000000000000.00'
    );
    expect(sumDecimalStrings(['10.125', '0.875', '-1.000'], 3)).toBe('10.000');
    expect(sumDecimalStrings(['1500000', '250000', '-50000'], 0)).toBe(
      '1700000'
    );
    expect(sumDecimalStrings([], 2)).toBe('0.00');
    expect(sumDecimalStrings(['10', 'invalid'], 2)).toBeNull();
  });

  test('rejects excess fractional precision while accepting exact multiples', () => {
    expect(parseDecimalToMinor('100.5', 0)).toBeNull();
    expect(parseDecimalToMinor('100.00', 0)).toBe(100n);
    expect(parseDecimalToMinor('10.1234', 3)).toBeNull();
    expect(parseDecimalToMinor('10.123', 3)).toBe(10123n);
    expect(parseDecimalToMinor('10.1230', 3)).toBe(10123n);
    expect(parseDecimalToMinor('-0.05', 2)).toBe(-5n);
    expect(minorToDecimalString(-5n, 2)).toBe('-0.05');
    expect(minorToTrimmedDecimalString(10100n, 3)).toBe('10.1');
    expect(minorToTrimmedDecimalString(0n, 2)).toBe('0');
    expect(minorToTrimmedDecimalString(-10000n, 2)).toBe('-100');
    expect(minorToTrimmedDecimalString(-5n, 2)).toBe('-0.05');
    expect(minorToTrimmedDecimalString(100n, 0)).toBe('100');
  });

  test('evaluates arithmetic expressions with operator precedence and division-by-zero guard', () => {
    // 10 + 5 * 2 = 20 (not 30)
    expect(parseAmountInputToMinor('10+5*2', 'USD')).toBe(2000n);
    // 100 - 25 / 5 = 95
    expect(parseAmountInputToMinor('100 - 25 / 5', 'USD')).toBe(9500n);
    // 0.1 + 0.2 exact = 0.30 USD
    expect(parseAmountInputToMinor('0.1+0.2', 'USD')).toBe(30n);
    // Division by zero returns null
    expect(evaluateAmountExpression('10/0')).toBeNull();
    expect(parseAmountInputToMinor('10/0', 'USD')).toBeNull();
    // Excess precision from expression rejected for VND and KWD
    expect(parseAmountInputToMinor('100.5', 'VND')).toBeNull();
    expect(parseAmountInputToMinor('10/4', 'VND')).toBeNull();
    expect(parseAmountInputToMinor('10/4', 'USD')).toBe(250n);
    expect(parseAmountInputToMinor('10.1234', 'KWD')).toBeNull();
    expect(parseAmountInputToMinor('10.123', 'KWD')).toBe(10123n);
    // Vietnamese locale separators (dot grouping, comma decimal)
    expect(normalizeAmountInput('1.250,50', ',', '.')).toBe('1250.50');
    expect(parseAmountInputToMinor('1.250,50', 'EUR', ',', '.')).toBe(125050n);
    expect(containsAmountOperator('10+5', '.', ',')).toBe(true);
    expect(containsAmountOperator('1,250.50', '.', ',')).toBe(false);
    // Malformed inputs
    expect(parseAmountInputToMinor('', 'USD')).toBeNull();
    expect(parseAmountInputToMinor('.', 'USD')).toBeNull();
    expect(parseAmountInputToMinor('10++', 'USD')).toBeNull();
    expect(parseAmountInputToMinor('abc', 'USD')).toBeNull();
  });

  test('converts currencies via USD pivot with exact rounding', () => {
    // 10 USD -> 250000 VND
    expect(convertCurrencyDecimal('10', 'USD', 'VND', SAMPLE_RATES)).toBe(
      '250000'
    );
    // 80 EUR -> 100 USD -> 2500000 VND
    expect(convertCurrencyDecimal('80', 'EUR', 'VND', SAMPLE_RATES)).toBe(
      '2500000'
    );
    // 1 USD -> 0.305 KWD (3 decimals)
    expect(convertCurrencyToMinor('1', 'USD', 'KWD', SAMPLE_RATES)).toBe(305n);
    // Same currency identity
    expect(convertCurrencyDecimal('42.5', 'USD', 'usd', [])).toBe('42.50');
    // Missing or non-positive rate returns null
    expect(convertCurrencyDecimal('10', 'USD', 'GBP', SAMPLE_RATES)).toBeNull();
    expect(
      convertCurrencyDecimal('10', 'USD', 'GBP', [
        {
          baseCurrency: 'USD',
          targetCurrency: 'GBP',
          rate: '0',
          date: '2026-12-25',
        },
      ])
    ).toBeNull();
  });
});
