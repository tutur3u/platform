import { describe, expect, it } from 'vitest';
import {
  type AmountProblem,
  caretAfterDigits,
  readAmount,
  regroupAmount,
  tidyAmount,
} from './amount-text';

describe('the amount in a text', () => {
  it.each<[string, number | AmountProblem | null, (number | AmountProblem)?]>([
    // Text, read on the English page, read on the Vietnamese page if different.
    ['', null],
    ['   ', null],
    [' 15 ', 15],
    ['203000000', 203_000_000],
    ['203,000,000', 203_000_000],
    ['203.000.000', 203_000_000],
    ['203 000 000', 203_000_000],
    ['250 000', 250_000],
    ['203.000.000 ₫', 203_000_000],
    ['203,000,000 VND', 203_000_000],
    ['9007199254740991', 9_007_199_254_740_991],
    // One mark before three digits: thousands here, decimals there.
    ['250,000', 250_000, 'two_ways'],
    ['250.000', 'two_ways', 250_000],
    ['100.004', 'two_ways', 100_004],
    ['12.5', 'decimals'],
    ['12,5', 'decimals'],
    ['0.500', 'decimals'],
    ['203.', 'decimals'],
    ['203,000,000.00', 'decimals'],
    ['203.000.000,00', 'decimals'],
    ['203,000.000', 'decimals'],
    ['12.0000000000000000001', 'decimals'],
    ['0', 'not_positive'],
    ['000', 'not_positive'],
    ['-5', 'not_positive'],
    ['−203000000', 'not_positive'],
    ['-203.000.000', 'not_positive'],
    ['1e3', 'unreadable'],
    ['1e9', 'unreadable'],
    ['20,30,000', 'unreadable'],
    ['2030,000,000', 'unreadable'],
    ['203,000,00', 'unreadable'],
    ['5-3', 'unreadable'],
    ['203 million', 'unreadable'],
    ['₫', 'unreadable'],
    ['9007199254740993', 'too_large'],
    ['99999999999999999999', 'too_large'],
  ])('%j', (text, english, vietnamese = english ?? undefined) => {
    for (const [locale, expected] of [
      ['en', english],
      ['vi', vietnamese ?? null],
    ] as const) {
      expect(readAmount(text, locale), locale).toEqual(
        typeof expected === 'string'
          ? { amount: null, problem: expected }
          : { amount: expected, problem: null }
      );
    }
  });

  it('is written as the page writes amounts, and only when it is accepted', () => {
    expect(tidyAmount('203.000.000', 'en')).toBe('203,000,000');
    expect(tidyAmount('203,000,000', 'vi')).toBe('203.000.000');
    for (const text of ['', '0', '-5', '250.000', '12.5', '1e9']) {
      expect(tidyAmount(text, 'en')).toBe(text);
    }
  });
});

describe('typing in a grouped amount', () => {
  it.each([
    ['', '5', '5'],
    ['203', '2030', '2,030'],
    ['2,030', '2,0300', '20,300'],
    ['1,234', '1,23', '123'],
    // Deleting a mark puts it back: the digits did not change.
    ['1,234', '1234', '1,234'],
    ['1,234', '', null],
    ['0', '05', '5'],
    // Marks a person writes stay as they are written.
    ['203', '203.', null],
    ['203.', '203.0', null],
    ['1', '1,', null],
    ['1,234,567', '12.5', null],
    ['', '-5', null],
    ['12', '12a', null],
  ])('%j to %j', (previous, next, shown) => {
    expect(regroupAmount(previous, next, 'en')).toBe(shown);
  });

  it('never turns decimals into thousands', () => {
    expect(regroupAmount('1', '1.', 'vi')).toBeNull();
    expect(regroupAmount('1.', '1.5', 'vi')).toBeNull();
  });

  it('keeps the caret behind the digit just typed', () => {
    expect(caretAfterDigits('20,300', 3)).toBe(4);
    expect(caretAfterDigits('20,300', 0)).toBe(0);
  });
});
