// Matches apps/mobile/lib/features/finance/view/transaction_detail_sheet_amount_parsing.dart

import {
  currencyFractionDigits,
  decimalStringToRational,
  makeRational,
  rationalToMinorExact,
  type Rational,
} from './decimal';
import { trimFraction } from '../shared/money';

/** Stands for a number that cannot be read; every parser here refuses it. */
const UNREADABLE_NUMBER = '?';

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Reads one typed number into a plain `.` decimal, or null when it could mean
 * two different amounts. A separator only counts as grouping when every group
 * has three digits; otherwise the other language's separator is a decimal one,
 * so both `100,50` and `100.50` mean the same in every language.
 */
function readNumberToken(
  token: string,
  decimal: string,
  grouping: string,
  wholeUnitsOnly: boolean
): string | null {
  if (/^\d+$/.test(token)) return token;
  // Without decimals `50.000` and `50,000` can only mean fifty thousand.
  if (
    wholeUnitsOnly &&
    /^[1-9]\d{0,2}(?:(?:\.\d{3})+|(?:,\d{3})+)$/.test(token)
  ) {
    return token.replace(/[.,]/g, '');
  }
  const d = escapeForRegExp(decimal);
  const own = new RegExp(`^(\\d*)${d}(\\d*)$`).exec(token);
  if (decimal.length > 0 && own && `${own[1]}${own[2]}`.length > 0) {
    return `${own[1]}.${own[2]}`;
  }
  if (grouping.length === 0) return null;
  const g = escapeForRegExp(grouping);
  if (new RegExp(`^[1-9]\\d{0,2}(?:${g}\\d{3})+(?:${d}\\d*)?$`).test(token)) {
    return token.split(grouping).join('').split(decimal).join('.');
  }
  // Written completely in the other language's way: `1.250,50` or `1.000.000`.
  if (
    new RegExp(
      `^[1-9]\\d{0,2}(?:(?:${d}\\d{3})+${g}\\d*|(?:${d}\\d{3}){2,})$`
    ).test(token)
  ) {
    return token.split(decimal).join('').split(grouping).join('.');
  }
  const other = new RegExp(`^(\\d*)${g}(\\d{0,3})$`).exec(token);
  if (other && `${other[1]}${other[2]}`.length > 0) {
    return `${other[1]}.${other[2]}`;
  }
  return null;
}

/**
 * Normalizes user amount input: removes whitespace and grouping and writes the
 * decimal separator as `.`. A number that cannot be read safely becomes `?`.
 * Pass the currency's `fractionDigits` for money, so that both signs group in
 * currencies without decimals.
 */
export function normalizeAmountInput(
  rawValue: string,
  decimalSeparator: string,
  groupingSeparator: string,
  fractionDigits?: number
): string {
  const compact = rawValue.replace(/\s/g, '');
  // A factor such as `1.125` can be a rate, so it is not read as grouped.
  const wholeUnitsOnly = fractionDigits === 0 && !/[*/]/.test(compact);
  return compact.replace(
    /[^+\-*/]+/g,
    (token) =>
      readNumberToken(
        token,
        decimalSeparator,
        groupingSeparator,
        wholeUnitsOnly
      ) ?? UNREADABLE_NUMBER
  );
}

/**
 * Whether a normalized amount may be a grouped number read as a decimal one,
 * such as `1.250` typed for 1,250 dollars. Three decimals only exist in
 * currencies that have them, so such an amount is refused instead of guessed.
 * The same goes for every number of a calculation: `1.250*2` is refused too.
 */
export function isAmbiguousAmount(
  normalized: string,
  fractionDigits: number
): boolean {
  if (fractionDigits >= 3) return false;
  return normalized
    .split(/[+\-*/]/)
    .some((token) => /^[1-9]\d{0,2}\.\d{3}$/.test(token));
}

/**
 * Writes a stored `.` decimal the way it is typed in the person's language.
 * Input fields start with this, never with the stored text itself. Exactly
 * three decimals could be read as grouping, so they are written shorter
 * (`1.250` as `1.25`) or with one more zero (`1.125` as `1.1250`).
 */
export function toAmountInputText(
  canonical: string,
  decimalSeparator: string
): string {
  const unmistakable = /^-?\d+\.\d{3}$/.test(canonical)
    ? canonical.endsWith('0')
      ? trimFraction(canonical)
      : `${canonical}0`
    : canonical;
  return unmistakable.split('.').join(decimalSeparator);
}

export function containsAmountOperator(
  rawValue: string,
  decimalSeparator: string,
  groupingSeparator: string
): boolean {
  const normalized = normalizeAmountInput(
    rawValue,
    decimalSeparator,
    groupingSeparator
  );
  return /[+\-*/]/.test(normalized);
}

class AmountExpressionParser {
  private index = 0;

  constructor(private readonly source: string) {}

  parse(): Rational | null {
    const value = this.parseExpression();
    if (value === null) return null;
    if (this.index !== this.source.length) return null;
    return value;
  }

  private parseExpression(): Rational | null {
    let value = this.parseTerm();
    if (value === null) return null;

    while (this.index < this.source.length) {
      if (this.match('+')) {
        const rhs = this.parseTerm();
        if (rhs === null) return null;
        value = makeRational(
          value.num * rhs.den + rhs.num * value.den,
          value.den * rhs.den
        );
        if (value === null) return null;
        continue;
      }
      if (this.match('-')) {
        const rhs = this.parseTerm();
        if (rhs === null) return null;
        value = makeRational(
          value.num * rhs.den - rhs.num * value.den,
          value.den * rhs.den
        );
        if (value === null) return null;
        continue;
      }
      break;
    }

    return value;
  }

  private parseTerm(): Rational | null {
    let value = this.parseFactor();
    if (value === null) return null;

    while (this.index < this.source.length) {
      if (this.match('*')) {
        const rhs = this.parseFactor();
        if (rhs === null) return null;
        value = makeRational(value.num * rhs.num, value.den * rhs.den);
        if (value === null) return null;
        continue;
      }
      if (this.match('/')) {
        const rhs = this.parseFactor();
        if (rhs === null || rhs.num === 0n) return null;
        value = makeRational(value.num * rhs.den, value.den * rhs.num);
        if (value === null) return null;
        continue;
      }
      break;
    }

    return value;
  }

  private parseFactor(): Rational | null {
    if (this.match('+')) return this.parseFactor();
    if (this.match('-')) {
      const val = this.parseFactor();
      return val === null ? null : { num: -val.num, den: val.den };
    }
    return this.parseNumber();
  }

  private parseNumber(): Rational | null {
    const start = this.index;
    let hasDecimal = false;
    while (this.index < this.source.length) {
      const ch = this.source[this.index];
      if (ch !== undefined && ch >= '0' && ch <= '9') {
        this.index++;
        continue;
      }
      if (ch === '.' && !hasDecimal) {
        hasDecimal = true;
        this.index++;
        continue;
      }
      break;
    }
    if (this.index === start) return null;
    const token = this.source.slice(start, this.index);
    if (token === '.') return null;
    const normalizedToken = token.startsWith('.')
      ? `0${token}`
      : token.endsWith('.')
        ? token.slice(0, -1)
        : token;
    return decimalStringToRational(normalizedToken);
  }

  private match(expected: string): boolean {
    if (
      this.index >= this.source.length ||
      this.source[this.index] !== expected
    ) {
      return false;
    }
    this.index++;
    return true;
  }
}

/** Evaluates an arithmetic amount expression with exact rational precedence (`*`/`/` before `+`/`-`). */
export function evaluateAmountExpression(
  rawValue: string,
  decimalSeparator = '.',
  groupingSeparator = ',',
  fractionDigits?: number
): Rational | null {
  const normalized = normalizeAmountInput(
    rawValue,
    decimalSeparator,
    groupingSeparator,
    fractionDigits
  );
  if (normalized.length === 0) return null;
  if (!/^[0-9+\-*/.]+$/.test(normalized)) return null;
  return new AmountExpressionParser(normalized).parse();
}

/**
 * Evaluates a user amount expression and validates that its precision does not
 * exceed the allowed fraction digits of `currencyCode`. Returns integer minor units
 * or null if invalid.
 */
export function parseAmountInputToMinor(
  rawValue: string,
  currencyCode: string,
  decimalSeparator = '.',
  groupingSeparator = ','
): bigint | null {
  const fractionDigits = currencyFractionDigits(currencyCode);
  const normalized = normalizeAmountInput(
    rawValue,
    decimalSeparator,
    groupingSeparator,
    fractionDigits
  );
  if (isAmbiguousAmount(normalized, fractionDigits)) return null;
  const evaluated = evaluateAmountExpression(
    rawValue,
    decimalSeparator,
    groupingSeparator,
    fractionDigits
  );
  if (evaluated === null) return null;
  return rationalToMinorExact(evaluated, fractionDigits);
}
