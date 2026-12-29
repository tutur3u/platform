import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '../../l10n';
import {
  normalizeAmountInput,
  parseAmountInputToMinor,
} from '../../logic/finance/amountExpression';
import { normalizeHexColor } from '../../logic/shared/json';
import {
  currencyFractionDigits,
  decimalStringToRational,
  MASKED_AMOUNT,
  minorToTrimmedDecimalString,
} from '../../logic/shared/money';
import {
  compareCalendarDates,
  formatDateKey,
  parseDateKey,
} from '../../logic/shared/zonedTime';
import type { SorbetHueName } from '../../ui';

export { MASKED_AMOUNT };

export function localeSeparators(locale: Locale): {
  decimal: string;
  grouping: string;
} {
  return locale === 'vi'
    ? { decimal: ',', grouping: '.' }
    : { decimal: '.', grouping: ',' };
}

/**
 * Parses a localized currency amount via finance logic, enforcing the
 * currency's allowed fraction digits and returning the canonical decimal string.
 */
export function parseFinanceAmount(
  raw: string,
  currencyCode: string,
  locale: Locale,
  options: { allowNegative?: boolean } = {}
): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const { decimal, grouping } = localeSeparators(locale);
  const normalized = normalizeAmountInput(
    trimmed,
    decimal,
    grouping,
    currencyFractionDigits(currencyCode)
  );
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
    return null;
  }
  const minor = parseAmountInputToMinor(
    trimmed,
    currencyCode,
    decimal,
    grouping
  );
  if (minor === null || minor === 0n) return null;
  if (!options.allowNegative && minor < 0n) return null;
  return minorToTrimmedDecimalString(
    minor,
    currencyFractionDigits(currencyCode)
  );
}

/**
 * Normalizes a typed percentage or rate through `normalizeAmountInput` without
 * grouping or fraction digits so `7,125` and `7.125` both read as `7.125`.
 */
export function normalizeRateInput(raw: string): string {
  const decimal = raw.includes(',') && !raw.includes('.') ? ',' : '.';
  return normalizeAmountInput(raw, decimal, '');
}

/**
 * Parses a localized non-negative percentage or rate (e.g. interest rate or
 * alert threshold) using shared `normalizeAmountInput` without grouping and
 * exact rational parsing.
 */
export function parseFinanceRate(
  raw: string,
  _locale: Locale,
  options: { max?: number } = {}
): { canonical: string; isZero: boolean } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null;
  const normalized = normalizeRateInput(trimmed);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.endsWith('.')
      ? normalized.slice(0, -1)
      : normalized;
  const rational = decimalStringToRational(canonical);
  if (rational === null || rational.num < 0n) return null;
  if (options.max !== undefined) {
    const maxNum = BigInt(options.max) * rational.den;
    if (rational.num > maxNum) return null;
  }
  const cleaned = canonical
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
  return {
    canonical: cleaned.length === 0 ? '0' : cleaned,
    isZero: rational.num === 0n,
  };
}

export function resolveErrorMessage(
  error: unknown,
  describeError: ((error: unknown) => string | null | undefined) | undefined,
  fallback: string
): string {
  const described = describeError?.(error)?.trim();
  if (described && described.length > 0) return described;
  return fallback;
}

export function defaultTodayIso(): string {
  const now = new Date();
  return formatDateKey({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

export function defaultMonthStartIso(todayIso?: string): string {
  const parsed = todayIso ? parseDateKey(todayIso) : null;
  if (parsed) {
    return formatDateKey({ year: parsed.year, month: parsed.month, day: 1 });
  }
  const now = new Date();
  return formatDateKey({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: 1,
  });
}

export function normalizeIsoDate(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const parsed = parseDateKey(raw);
  return parsed ? formatDateKey(parsed) : null;
}

export function isEndDateValid(
  startIso: string,
  endIso: string | null
): boolean {
  if (endIso === null) return false;
  const start = parseDateKey(startIso);
  const end = parseDateKey(endIso);
  if (!start || !end) return false;
  return compareCalendarDates(end, start) >= 0;
}

export const SORBET_HUE_HEX: Record<SorbetHueName, string> = {
  blue: '#2A55A8',
  green: '#2B6E22',
  orange: '#94480A',
  red: '#A8302E',
  yellow: '#7A5800',
  purple: '#6236B0',
  pink: '#A2286A',
  teal: '#17675E',
  gray: '#5A535C',
};

export function normalizeColorHex(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  return normalizeHexColor(raw);
}

/**
 * Scoped form draft state:
 * - Resets completely when `identity` changes (new scope or different record).
 * - On background refreshes for the same `identity`, updates untouched fields
 *   from `source` while preserving every field the user has modified.
 */
export function useScopedDraft<T extends object>(options: {
  source: T;
  ready: boolean;
  identity: string;
}) {
  const { source, ready, identity } = options;
  const [values, setValues] = useState<T>(source);
  const [baseline, setBaseline] = useState<T>(source);
  const hydratedIdentityRef = useRef<string | null>(ready ? identity : null);
  const baselineRef = useRef<T>(source);

  useEffect(() => {
    if (!ready) {
      hydratedIdentityRef.current = null;
      return;
    }
    if (hydratedIdentityRef.current !== identity) {
      hydratedIdentityRef.current = identity;
      baselineRef.current = source;
      setValues(source);
      setBaseline(source);
      return;
    }
    const prevBaseline = baselineRef.current;
    baselineRef.current = source;
    setBaseline(source);
    setValues((prev) => {
      let changed = false;
      const next = { ...prev };
      const keys = Object.keys(source) as (keyof T)[];
      for (const key of keys) {
        if (
          Object.is(prev[key], prevBaseline[key]) &&
          !Object.is(prev[key], source[key])
        ) {
          next[key] = source[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [ready, identity, source]);

  const updateField = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback((nextValues: T) => {
    baselineRef.current = nextValues;
    setValues(nextValues);
    setBaseline(nextValues);
  }, []);

  const isDirty = (Object.keys(values) as (keyof T)[]).some(
    (key) => !Object.is(values[key], baseline[key])
  );

  return {
    values,
    baseline,
    isDirty,
    setValues,
    updateField,
    reset,
  };
}
