import type { Locale } from '../../l10n';
import {
  parseAmountInputToMinor,
  toAmountInputText,
} from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  minorToDecimalString,
  minorToTrimmedDecimalString,
  parseDecimalToMinorRounded,
} from '../../logic/shared/money';
import { formatInventoryMoney } from '../inventory/formatters';

/*
 * A listing stores its price as a whole number of the currency's smallest
 * unit: 4900 is 49.00 dollars, and 45000 is 45,000 dong. Stock prices are
 * plain amounts: 49 is 49 dollars.
 */

function listingPriceDecimal(price: number, currency: string): string | null {
  if (!Number.isSafeInteger(price)) return null;
  return minorToDecimalString(BigInt(price), currencyFractionDigits(currency));
}

export function formatListingPrice(
  price: number,
  currency: string,
  locale: Locale
): string {
  return formatInventoryMoney(
    listingPriceDecimal(price, currency),
    currency,
    locale
  );
}

function inputText(minor: bigint, currency: string, locale: Locale): string {
  return toAmountInputText(
    minorToTrimmedDecimalString(minor, currencyFractionDigits(currency)),
    locale === 'vi' ? ',' : '.'
  );
}

export function listingPriceInputText(
  price: number,
  currency: string,
  locale: Locale
): string {
  return Number.isSafeInteger(price)
    ? inputText(BigInt(price), currency, locale)
    : '';
}

/** A missing or zero stock price stays empty, so nobody publishes it by mistake. */
export function stockPriceInputText(
  price: number,
  currency: string,
  locale: Locale
): string {
  if (!Number.isFinite(price)) return '';
  const minor = parseDecimalToMinorRounded(
    String(price),
    currencyFractionDigits(currency)
  );
  return minor !== null && minor > 0n ? inputText(minor, currency, locale) : '';
}

/** Reads a typed price into the listing's smallest unit, or null. */
export function readListingPrice(
  raw: string,
  currency: string,
  locale: Locale
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const minor = parseAmountInputToMinor(
    trimmed,
    currency,
    locale === 'vi' ? ',' : '.',
    locale === 'vi' ? '.' : ','
  );
  if (minor === null || minor < 0n) return null;
  const price = Number(minor);
  return Number.isSafeInteger(price) ? price : null;
}
