// Exact BigInt minor-unit money parsing, currency metadata, and formatting.

import { asNullableDecimalString } from './json';

export const MASKED_AMOUNT = '••••••';
export const UNICODE_MINUS = '\u2212';
export const UNREADABLE_AMOUNT = '—';

export interface FormatMoneyOptions {
  readonly signed?: boolean;
  readonly approximate?: boolean;
  readonly showAmounts?: boolean;
}

export interface MoneyAccessibilityOptions {
  readonly showAmounts: boolean;
  readonly hiddenLabel: string;
  readonly unreadableLabel: string;
}

const THREE_DECIMAL_CURRENCIES = new Set([
  'BHD',
  'IQD',
  'JOD',
  'KWD',
  'LYD',
  'OMR',
  'TND',
]);

const ZERO_DECIMAL_CURRENCIES = new Set([
  'ALL',
  'BIF',
  'CLP',
  'COP',
  'DJF',
  'GNF',
  'HUF',
  'IDR',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'LAK',
  'MGA',
  'PKR',
  'PYG',
  'RWF',
  'SOS',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
  'YER',
]);

const fractionDigitsCache = new Map<string, number>();

/** Returns ISO fraction digits for a currency code (0, 2, or 3). */
export function currencyFractionDigits(currencyCode: string): number {
  const upper = currencyCode.trim().toUpperCase();
  if (upper.length === 0) return 2;
  if (THREE_DECIMAL_CURRENCIES.has(upper)) return 3;
  if (ZERO_DECIMAL_CURRENCIES.has(upper)) return 0;

  const cached = fractionDigitsCache.get(upper);
  if (cached !== undefined) return cached;

  let digits = 2;
  try {
    const resolved = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: upper,
    }).resolvedOptions();
    if (typeof resolved.maximumFractionDigits === 'number') {
      digits = resolved.maximumFractionDigits;
    }
  } catch {
    digits = 2;
  }
  fractionDigitsCache.set(upper, digits);
  return digits;
}

/** Returns the conventional display symbol for common currency codes. */
export function currencySymbol(currencyCode: string): string {
  const upper = currencyCode.trim().toUpperCase();
  switch (upper) {
    case 'USD':
      return '$';
    case 'VND':
      return '\u20ab';
    case 'EUR':
      return '\u20ac';
    case 'GBP':
      return '\u00a3';
    case 'JPY':
      return '\u00a5';
    default:
      return upper;
  }
}

function pow10BigInt(exp: number): bigint {
  let result = 1n;
  for (let i = 0; i < exp; i++) {
    result *= 10n;
  }
  return result;
}

/** Exact rational number `num / den` with `den > 0n`. */
export interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function makeRational(num: bigint, den: bigint): Rational | null {
  if (den === 0n) return null;
  const normNum = den < 0n ? -num : num;
  const normDen = den < 0n ? -den : den;
  if (normNum === 0n) return { num: 0n, den: 1n };
  const g = gcdBigInt(normNum, normDen);
  return { num: normNum / g, den: normDen / g };
}

/** Parses a plain decimal string (no operators) into an exact Rational. */
export function decimalStringToRational(raw: string): Rational | null {
  const trimmed = raw.trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const negative = match[1] === '-';
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? '';
  const scale = fracPart.length;
  const magnitude = BigInt(`${intPart}${fracPart}`);
  return makeRational(negative ? -magnitude : magnitude, pow10BigInt(scale));
}

/**
 * Converts an exact Rational into integer minor units at `scale` using
 * half-away-from-zero rounding (matching Dart `double.round()`).
 */
export function rationalToMinorRounded(value: Rational, scale: number): bigint {
  const scaledNum = value.num * pow10BigInt(scale);
  const negative = scaledNum < 0n;
  const absNum = negative ? -scaledNum : scaledNum;
  const quotient = absNum / value.den;
  const remainder = absNum % value.den;
  const rounded = remainder * 2n >= value.den ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/**
 * Converts an exact Rational into integer minor units at `scale` only if it
 * represents an exact multiple of `10^(-scale)`. Returns null otherwise.
 */
export function rationalToMinorExact(
  value: Rational,
  scale: number
): bigint | null {
  const scaledNum = value.num * pow10BigInt(scale);
  if (scaledNum % value.den !== 0n) return null;
  return scaledNum / value.den;
}

/** Parses a decimal string into integer minor units at `scale`, rejecting excess precision. */
export function parseDecimalToMinor(raw: string, scale: number): bigint | null {
  const rational = decimalStringToRational(raw);
  if (rational === null) return null;
  return rationalToMinorExact(rational, scale);
}

/** Parses a decimal string into integer minor units at `scale` with half-away-from-zero rounding. */
export function parseDecimalToMinorRounded(
  raw: string,
  scale: number
): bigint | null {
  const rational = decimalStringToRational(raw);
  if (rational === null) return null;
  return rationalToMinorRounded(rational, scale);
}

/** Converts integer minor units at `scale` into a fixed decimal string. */
export function minorToDecimalString(minor: bigint, scale: number): string {
  if (minor === 0n) {
    return scale > 0 ? `0.${'0'.repeat(scale)}` : '0';
  }
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const digits = abs.toString();
  const sign = negative ? '-' : '';
  if (scale <= 0) {
    return `${sign}${digits}`;
  }
  if (digits.length <= scale) {
    return `${sign}0.${digits.padStart(scale, '0')}`;
  }
  const splitAt = digits.length - scale;
  return `${sign}${digits.slice(0, splitAt)}.${digits.slice(splitAt)}`;
}

/** Drops the zeros at the end of a fraction, and a point left without one. */
export function trimFraction(decimal: string): string {
  if (!decimal.includes('.')) return decimal;
  let end = decimal.length;
  while (decimal[end - 1] === '0') end -= 1;
  if (decimal[end - 1] === '.') end -= 1;
  return decimal.slice(0, end);
}

/** Converts a minor amount to a trimmed decimal string (no trailing fraction zeros). */
export function minorToTrimmedDecimalString(
  minor: bigint,
  scale: number
): string {
  const fixed = minorToDecimalString(minor, scale);
  if (scale <= 0) return fixed;
  const trimmed = trimFraction(fixed);
  return trimmed === '-0' || trimmed.length === 0 ? '0' : trimmed;
}

/** Sums decimal strings using exact BigInt minor units. Returns null if any value is unreadable. */
export function sumDecimalStrings(
  values: readonly string[],
  scale: number
): string | null {
  let total = 0n;
  for (const val of values) {
    const minor = parseDecimalToMinorRounded(val, scale);
    if (minor === null) return null;
    total += minor;
  }
  return minorToDecimalString(total, scale);
}

function groupIntegerDigits(digits: string, separator: string): string {
  const cleaned = digits.replace(/^0+(?=\d)/, '') || '0';
  let out = '';
  for (let i = 0; i < cleaned.length; i++) {
    const posFromRight = cleaned.length - i;
    if (i > 0 && posFromRight % 3 === 0) out += separator;
    out += cleaned[i];
  }
  return out;
}

/**
 * Formats integer minor units in `currencyCode` without floating-point arithmetic.
 * - VND uses 0 decimals, `.` grouping, and trailing ` ₫`
 * - Zero-decimal ISO currencies (JPY, KRW, CLP, etc.) omit decimal places
 * - Negative values prefix Unicode minus `−`; zero never carries `+` or `−`
 */
export function formatMinorMoney(
  minor: bigint,
  currencyCode: string,
  options: FormatMoneyOptions = {}
): string {
  const { signed = false, approximate = false, showAmounts = true } = options;
  if (!showAmounts) return MASKED_AMOUNT;

  const code = currencyCode.trim().toUpperCase();
  const digits = currencyFractionDigits(code);
  const absMinor = minor < 0n ? -minor : minor;
  const fixedAbs = minorToDecimalString(absMinor, digits);
  const dot = fixedAbs.indexOf('.');
  const intDigits = dot === -1 ? fixedAbs : fixedAbs.slice(0, dot);
  const fracDigits = dot === -1 ? '' : fixedAbs.slice(dot + 1);

  const sign =
    minor === 0n ? '' : minor < 0n ? UNICODE_MINUS : signed ? '+' : '';
  const approxPrefix = approximate ? '≈ ' : '';

  if (code === 'VND') {
    return `${approxPrefix}${sign}${groupIntegerDigits(intDigits, '.')} \u20ab`;
  }

  const groupedInt = groupIntegerDigits(intDigits, ',');
  const numberPart = digits > 0 ? `${groupedInt}.${fracDigits}` : groupedInt;
  const symbol = currencySymbol(code);
  const needsSpace = symbol === code;
  return `${approxPrefix}${sign}${symbol}${needsSpace ? ' ' : ''}${numberPart}`;
}

/**
 * Formats a decimal money amount string (or finite number) using exact BigInt
 * minor units and half-away-from-zero rounding.
 */
export function formatMoney(
  amount: string | number | null | undefined,
  currencyCode: string,
  options: FormatMoneyOptions = {}
): string {
  const { showAmounts = true } = options;
  if (!showAmounts) return MASKED_AMOUNT;
  if (amount === null || amount === undefined) return MASKED_AMOUNT;

  const decimal = asNullableDecimalString(amount);
  if (decimal === null) return UNREADABLE_AMOUNT;

  const digits = currencyFractionDigits(currencyCode);
  const minor = parseDecimalToMinorRounded(decimal, digits);
  if (minor === null) return UNREADABLE_AMOUNT;

  return formatMinorMoney(minor, currencyCode, options);
}

/**
 * Returns screen-reader text matching a formatted money string so hidden
 * amounts and unreadable values (`—`) remain distinguishable from empty.
 */
export function moneyAccessibilityLabel(
  formatted: string,
  options: MoneyAccessibilityOptions
): string {
  if (!options.showAmounts || formatted === MASKED_AMOUNT) {
    return options.hiddenLabel;
  }
  if (formatted === UNREADABLE_AMOUNT) {
    return options.unreadableLabel;
  }
  return formatted;
}
