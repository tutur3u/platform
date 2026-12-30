import type { Locale } from '../../l10n';
import {
  evaluateAmountExpression,
  isAmbiguousAmount,
  normalizeAmountInput,
  parseAmountInputToMinor,
} from '../../logic/finance/amountExpression';
import {
  minorToDecimalString,
  rationalToMinorExact,
} from '../../logic/finance/decimal';
import { currencyFractionDigits } from './formatMoney';

function separatorsForLocale(locale: Locale): {
  decimal: string;
  grouping: string;
} {
  return locale === 'vi'
    ? { decimal: ',', grouping: '.' }
    : { decimal: '.', grouping: ',' };
}

export function normalizeLocalizedAmount(
  rawValue: string,
  locale: Locale,
  fractionDigits?: number
): string {
  const { decimal, grouping } = separatorsForLocale(locale);
  return normalizeAmountInput(rawValue, decimal, grouping, fractionDigits);
}

/**
 * Parses a localized amount or simple arithmetic expression (e.g. "10+5",
 * "1,000.50" in EN, "1.000,50" in VI) through the shared exact reader
 * (`parseAmountInputToMinor` / `evaluateAmountExpression`), refusing ambiguous
 * values and enforcing the currency's allowed decimal places.
 */
export function parseLocalizedAmount(
  rawValue: string,
  currencyCode: string,
  locale: Locale,
  fractionDigitsOverride?: number
): number | null {
  const { decimal, grouping } = separatorsForLocale(locale);
  const allowedDigits =
    fractionDigitsOverride ?? currencyFractionDigits(currencyCode);

  let minor: bigint | null;
  if (fractionDigitsOverride === undefined) {
    minor = parseAmountInputToMinor(rawValue, currencyCode, decimal, grouping);
  } else {
    const normalized = normalizeAmountInput(
      rawValue,
      decimal,
      grouping,
      allowedDigits
    );
    if (normalized.length === 0 || !/^[0-9+\-*/.]+$/.test(normalized)) {
      return null;
    }
    if (isAmbiguousAmount(normalized, allowedDigits)) return null;
    const evaluated = evaluateAmountExpression(
      rawValue,
      decimal,
      grouping,
      allowedDigits
    );
    if (evaluated === null) return null;
    minor = rationalToMinorExact(evaluated, allowedDigits);
  }

  if (minor === null || minor <= 0n) return null;
  const value = Number(minorToDecimalString(minor, allowedDigits));
  return Number.isFinite(value) && value > 0 ? value : null;
}
