import { type Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
  parseAmountInputToMinor,
} from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  currencySymbol,
  formatMoney as formatSharedMoney,
  minorToDecimalString,
  parseDecimalToMinorRounded,
  UNICODE_MINUS,
  UNREADABLE_AMOUNT,
} from '../../logic/shared/money';
import { parseTimestamp } from '../../logic/shared/timestamp';

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function groupDigits(digits: string, separator: string): string {
  const cleaned = digits.replace(/^0+(?=\d)/, '') || '0';
  let out = '';
  for (let i = 0; i < cleaned.length; i += 1) {
    const posFromRight = cleaned.length - i;
    if (i > 0 && posFromRight % 3 === 0) out += separator;
    out += cleaned[i];
  }
  return out;
}

/**
 * Parses a typed quantity or non-money decimal through the shared reader
 * (`normalizeAmountInput` + `isAmbiguousAmount(normalized, 2)`), refusing
 * ambiguous 1-vs-1,000 inputs instead of guessing separators.
 */
export function parseLocalizedDecimal(
  raw: string,
  locale: Locale = 'en'
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const unsigned =
    trimmed.startsWith('+') || trimmed.startsWith('-')
      ? trimmed.slice(1)
      : trimmed;
  if (unsigned.length === 0 || /[+\-*/]/.test(unsigned)) return null;

  const decimalSeparator = locale === 'vi' ? ',' : '.';
  const groupingSeparator = locale === 'vi' ? '.' : ',';
  const normalized = normalizeAmountInput(
    trimmed,
    decimalSeparator,
    groupingSeparator
  );
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.startsWith('+.')
      ? `+0${normalized.slice(1)}`
      : normalized.startsWith('-.')
        ? `-0.${normalized.slice(2)}`
        : normalized.endsWith('.')
          ? normalized.slice(0, -1)
          : normalized;
  const parsed = Number(canonical);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses a typed non-negative money amount through `parseAmountInputToMinor`
 * using the record's currency and active locale separators.
 */
export function parseLocalizedMoneyNumber(
  raw: string,
  currencyCode: string,
  locale: Locale = 'en'
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const decimalSeparator = locale === 'vi' ? ',' : '.';
  const groupingSeparator = locale === 'vi' ? '.' : ',';
  const minor = parseAmountInputToMinor(
    trimmed,
    currencyCode,
    decimalSeparator,
    groupingSeparator
  );
  if (minor === null || minor < 0n) return null;
  const parsed = Number(
    minorToDecimalString(minor, currencyFractionDigits(currencyCode))
  );
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats a money amount with exact minor-unit rounding and locale-appropriate
 * grouping and decimal separators while preserving zero-decimal currencies.
 */
export function formatInventoryMoney(
  amount: string | number | null | undefined,
  currencyCode: string,
  locale: Locale = 'en'
): string {
  const code = currencyCode.trim().toUpperCase();
  if (code === 'VND' || locale === 'en') {
    return formatSharedMoney(amount, code);
  }
  if (amount === null || amount === undefined) return UNREADABLE_AMOUNT;
  const raw = typeof amount === 'number' ? String(amount) : amount.trim();
  if (raw.length === 0) return UNREADABLE_AMOUNT;

  const digits = currencyFractionDigits(code);
  const minor = parseDecimalToMinorRounded(raw, digits);
  if (minor === null) return UNREADABLE_AMOUNT;

  const absMinor = minor < 0n ? -minor : minor;
  const fixedAbs = minorToDecimalString(absMinor, digits);
  const dot = fixedAbs.indexOf('.');
  const intDigits = dot === -1 ? fixedAbs : fixedAbs.slice(0, dot);
  const fracDigits = dot === -1 ? '' : fixedAbs.slice(dot + 1);
  const sign = minor < 0n ? UNICODE_MINUS : '';

  const groupSep = locale === 'vi' ? '.' : ',';
  const decSep = locale === 'vi' ? ',' : '.';
  const groupedInt = groupDigits(intDigits, groupSep);
  const numberPart =
    digits > 0 ? `${groupedInt}${decSep}${fracDigits}` : groupedInt;
  const symbol = currencySymbol(code);
  const needsSpace = symbol === code;
  return `${sign}${symbol}${needsSpace ? ' ' : ''}${numberPart}`;
}

export function formatInventoryNumber(
  value: number,
  locale: Locale = 'en'
): string {
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return String(value);
  }
}

export function parseInventoryDateMs(
  raw: string | null | undefined
): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    const year = Number.parseInt(dateOnly[1] ?? '', 10);
    const month = Number.parseInt(dateOnly[2] ?? '', 10);
    const day = Number.parseInt(dateOnly[3] ?? '', 10);
    const localDate = new Date(year, month - 1, day);
    if (
      localDate.getFullYear() !== year ||
      localDate.getMonth() !== month - 1 ||
      localDate.getDate() !== day
    ) {
      return null;
    }
    return localDate.getTime();
  }
  const parsed = parseTimestamp(trimmed);
  return parsed ? parsed.getTime() : null;
}

export function formatInventoryDate(
  raw: string | null | undefined,
  locale: Locale = 'en'
): string {
  if (!raw) return '';
  const ms = parseInventoryDateMs(raw);
  if (ms === null) return raw;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      new Date(ms)
    );
  } catch {
    return raw;
  }
}

export function formatInventoryDateTime(
  raw: string | null | undefined,
  locale: Locale = 'en'
): string {
  if (!raw) return '';
  const ms = parseInventoryDateMs(raw);
  if (ms === null) return raw;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ms));
  } catch {
    return raw;
  }
}
