/** How many decimals each currency has. No other currency is known yet. */
const DIGITS = { VND: 0, USD: 2 } as const;
export type Currency = keyof typeof DIGITS;
const SIGNS: Readonly<Record<Currency, string>> = { VND: '₫', USD: '$' };
export type Language = 'en' | 'vi';
export const CURRENCIES = Object.keys(DIGITS) as Currency[];
export const isCurrency = (value: unknown): value is Currency =>
  typeof value === 'string' && Object.hasOwn(DIGITS, value);

/** An exact whole number of the smallest unit, or null. "007" is not one. */
export function readMinor(value: unknown): number | null {
  if (typeof value !== 'string' || !/^(?:0|-?[1-9]\d{0,15})$/.test(value))
    return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) ? amount : null;
}

/** SQL for an exact sum. As a number, a large one would lose its last digits. */
export const sumOf = (column: string): string =>
  `CAST(coalesce(sum(${column}), 0) AS TEXT)`;

/** For a field to type in, without separators: "1250000" or "12.50". */
export function plainAmount(minor: string, digits: number): string {
  const amount = BigInt(minor);
  const text = String(amount < 0n ? -amount : amount).padStart(digits + 1, '0');
  const at = text.length - digits;
  const behind = digits > 0 ? `.${text.slice(at)}` : '';
  return `${amount < 0n ? '-' : ''}${text.slice(0, at)}${behind}`;
}

const localeOf = (language: Language) =>
  language === 'vi' ? 'vi-VN' : 'en-US';

/** For reading: "1.250.000 ₫" or "$12.50". It takes sums of any size. */
export const showMoney = (
  minor: string,
  currency: Currency,
  language: Language
): string =>
  new Intl.NumberFormat(localeOf(language), {
    style: 'currency',
    currency,
  }).format(plainAmount(minor, DIGITS[currency]) as Intl.StringNumericLiteral);

/** A quantity without zeros at its end, so "1.5" is never read as 1500. */
export const showAmount = (
  minor: string,
  digits: number,
  language: Language
): string =>
  new Intl.NumberFormat(localeOf(language), {
    maximumFractionDigits: digits,
  }).format(plainAmount(minor, digits) as Intl.StringNumericLiteral);

/**
 * What somebody typed, as the smallest unit. Null if the separators are not
 * those of the language or if there are too many decimals: nothing is rounded.
 */
export function typedAmount(
  typed: string,
  digits: number,
  language: Language
): string | null {
  const [group, point] = language === 'vi' ? ['.', ','] : [',', '.'];
  const text = typed.trim();
  const [whole = '', part = '', ...more] = text.split(point);
  if (more.length > 0 || (text.includes(point) && part === '')) return null;
  const sound = whole.includes(group)
    ? new RegExp(`^-?\\d{1,3}(?:[${group}]\\d{3})+$`).test(whole)
    : /^-?\d+$/.test(whole);
  if (!sound || !/^\d*$/.test(part) || part.length > digits) return null;
  const all = whole.replaceAll(group, '') + part.padEnd(digits, '0');
  const minor = String(BigInt(all));
  return readMinor(minor) === null ? null : minor;
}

/** With or without the sign of this currency, at one end: "-$5", "5 ₫". */
export function typedMoney(
  typed: string,
  currency: Currency,
  language: Language
): string | null {
  const text = typed.trim();
  const sign = SIGNS[currency];
  const minus = text.startsWith('-') ? '-' : '';
  const rest = text.slice(minus.length);
  const amount = rest.startsWith(sign)
    ? minus + rest.slice(1).trimStart()
    : text.endsWith(sign)
      ? text.slice(0, -1)
      : text;
  return typedAmount(amount, DIGITS[currency], language);
}
