// Matches apps/mobile/lib/features/finance/view/transaction_detail_sheet_amount_parsing.dart and apps/mobile/lib/core/utils/currency_conversion.dart

import {
  currencyFractionDigits,
  currencySymbol,
  decimalStringToRational,
  formatMinorMoney,
  formatMoney,
  makeRational,
  MASKED_AMOUNT,
  minorToDecimalString,
  minorToTrimmedDecimalString,
  moneyAccessibilityLabel,
  parseDecimalToMinor,
  parseDecimalToMinorRounded,
  rationalToMinorExact,
  rationalToMinorRounded,
  sumDecimalStrings,
  UNICODE_MINUS,
  UNREADABLE_AMOUNT,
  type FormatMoneyOptions,
  type MoneyAccessibilityOptions,
  type Rational,
} from '../shared/money';
import type { ExchangeRate } from './types';

export {
  currencyFractionDigits,
  currencySymbol,
  decimalStringToRational,
  formatMinorMoney,
  formatMoney,
  makeRational,
  MASKED_AMOUNT,
  minorToDecimalString,
  minorToTrimmedDecimalString,
  moneyAccessibilityLabel,
  parseDecimalToMinor,
  parseDecimalToMinorRounded,
  rationalToMinorExact,
  rationalToMinorRounded,
  sumDecimalStrings,
  UNICODE_MINUS,
  UNREADABLE_AMOUNT,
  type FormatMoneyOptions,
  type MoneyAccessibilityOptions,
  type Rational,
};

/** Resolves exact exchange rate ratio `target / source` pivoted through USD. */
export function findUsdPivotRate(
  fromCurrency: string,
  toCurrency: string,
  rates: readonly ExchangeRate[]
): Rational | null {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (from.length === 0 || to.length === 0) return null;
  if (from === to) return { num: 1n, den: 1n };

  const lookupUsdRate = (code: string): Rational | null => {
    if (code === 'USD') return { num: 1n, den: 1n };
    for (const entry of rates) {
      if (
        entry.baseCurrency.trim().toUpperCase() === 'USD' &&
        entry.targetCurrency.trim().toUpperCase() === code
      ) {
        const parsed = decimalStringToRational(entry.rate);
        return parsed !== null && parsed.num > 0n ? parsed : null;
      }
    }
    return null;
  };

  const fromRate = lookupUsdRate(from);
  const toRate = lookupUsdRate(to);
  if (fromRate === null || toRate === null) return null;
  return makeRational(toRate.num * fromRate.den, toRate.den * fromRate.num);
}

/** Converts a decimal string between currencies as an exact unrounded Rational. */
export function convertCurrencyRational(
  amount: string,
  fromCurrency: string,
  toCurrency: string,
  rates: readonly ExchangeRate[]
): Rational | null {
  const parsed = decimalStringToRational(amount);
  if (parsed === null) return null;
  const ratio = findUsdPivotRate(fromCurrency, toCurrency, rates);
  if (ratio === null) return null;
  return makeRational(parsed.num * ratio.num, parsed.den * ratio.den);
}

/** Converts a decimal string between currencies, returning rounded minor units. */
export function convertCurrencyToMinor(
  amount: string,
  fromCurrency: string,
  toCurrency: string,
  rates: readonly ExchangeRate[]
): bigint | null {
  const converted = convertCurrencyRational(
    amount,
    fromCurrency,
    toCurrency,
    rates
  );
  if (converted === null) return null;
  return rationalToMinorRounded(converted, currencyFractionDigits(toCurrency));
}

/** Converts a decimal amount string between currencies and returns a fixed decimal string. */
export function convertCurrencyDecimal(
  amount: string,
  fromCurrency: string,
  toCurrency: string,
  rates: readonly ExchangeRate[]
): string | null {
  const minor = convertCurrencyToMinor(amount, fromCurrency, toCurrency, rates);
  if (minor === null) return null;
  return minorToDecimalString(minor, currencyFractionDigits(toCurrency));
}

export {
  containsAmountOperator,
  evaluateAmountExpression,
  isAmbiguousAmount,
  normalizeAmountInput,
  parseAmountInputToMinor,
  toAmountInputText,
} from './amountExpression';
