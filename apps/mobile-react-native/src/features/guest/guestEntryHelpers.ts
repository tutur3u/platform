import {
  parseAmountInputToMinor,
  toAmountInputText,
} from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  minorToTrimmedDecimalString,
} from '../../logic/shared/money';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { formatMessage, type Locale } from '../../l10n';
import type {
  GuestEntryRecord,
  GuestFinanceCurrency,
  GuestFinanceKind,
  GuestProductKey,
} from './types';

export interface EntryDraft {
  title: string;
  extra: string;
  financeKind: GuestFinanceKind;
  currency: GuestFinanceCurrency;
  numberText: string;
  dateIso: string;
  details: string;
}

const MAX_SAFE_QUANTITY = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_GUEST_VND_MINOR = 999_999_999_999n;
const MAX_GUEST_USD_MINOR = 99_999_999_999_999n;

/** Normalizes any valid ISO-8601 timestamp string to a canonical UTC ISO string. */
export function normalizeUtcIso(raw: string | null | undefined): string | null {
  const parsed = parseTimestamp(raw);
  return parsed ? parsed.toISOString() : null;
}

/** Builds initial editor draft values for a guest entry record. */
export function buildEntrySourceDraft(
  entry: GuestEntryRecord | null,
  product: GuestProductKey,
  defaultDateIso: string,
  locale: Locale = 'en'
): EntryDraft {
  const currency = entry?.currency ?? 'VND';
  const rawMinor = entry?.amountMinor ?? null;
  const absMinor =
    rawMinor !== null ? (rawMinor < 0n ? -rawMinor : rawMinor) : null;
  const decimal = locale === 'vi' ? ',' : '.';
  const numberText =
    product === 'finance' && absMinor !== null
      ? toAmountInputText(
          minorToTrimmedDecimalString(
            absMinor,
            currencyFractionDigits(currency)
          ),
          decimal
        )
      : product === 'inventory' &&
          entry?.quantity !== undefined &&
          entry?.quantity !== null
        ? String(entry.quantity)
        : '';
  return {
    title: entry?.title ?? '',
    extra: entry?.extra ?? '',
    financeKind: rawMinor !== null && rawMinor > 0n ? 'income' : 'expense',
    currency,
    numberText,
    dateIso: normalizeUtcIso(entry?.dateIso) ?? defaultDateIso,
    details: entry?.details ?? '',
  };
}

/** Formats an ISO timestamp as a localized local medium date + short time. */
export function formatGuestDateTime(iso: string, locale: Locale): string {
  const parsed = parseTimestamp(iso);
  if (!parsed) return iso;
  return formatMessage(
    '{value, date, medium} · {value, time, short}',
    { value: parsed },
    locale
  );
}

/**
 * Exact guest finance amount parser via `parseAmountInputToMinor`:
 * - VND: positive whole units up to 12 digits (accepts both `50.000` and `50,000`, rejects cents)
 * - USD: positive amount up to 12 integer digits and 2 cents (accepts `,` and `.`, refuses ambiguous inputs)
 */
export function parseExactGuestFinance(
  raw: string,
  currency: GuestFinanceCurrency,
  locale: Locale = 'en'
): bigint | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const decimal = locale === 'vi' ? ',' : '.';
  const grouping = locale === 'vi' ? '.' : ',';
  const minor = parseAmountInputToMinor(trimmed, currency, decimal, grouping);
  const maxMinor =
    currency === 'VND' ? MAX_GUEST_VND_MINOR : MAX_GUEST_USD_MINOR;
  if (minor === null || minor <= 0n || minor > maxMinor) return null;
  return minor;
}

/** Parses a non-negative base-10 inventory quantity within JS safe integer range. */
export function parseGuestInventoryQuantity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const normalized = trimmed.replace(/^0+(?=\d)/, '');
  if (normalized.length > 16) return null;
  const parsedBigInt = BigInt(normalized);
  if (parsedBigInt > MAX_SAFE_QUANTITY) return null;
  const parsed = Number(parsedBigInt);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
