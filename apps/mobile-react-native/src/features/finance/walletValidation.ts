import { getMessages, type Locale } from '../../l10n';
import {
  containsAmountOperator,
  currencyFractionDigits,
  decimalStringToRational,
  minorToTrimmedDecimalString,
  parseAmountInputToMinor,
} from '../../logic/finance/decimal';
import {
  compareCalendarDates,
  parseDateKey,
} from '../../logic/shared/zonedTime';
import { localeSeparators, normalizeRateInput } from './financeHelpers';
import { isSupportedCurrencyCode } from './walletCatalog';
import type {
  WalletDeleteErrorCode,
  WalletFieldErrors,
  WalletFormDraft,
} from './walletTypes';

export const WALLET_NAME_MAX_LENGTH = 255;
export const WALLET_DESCRIPTION_MAX_LENGTH = 500;
export const FINANCE_MIN_DATE = '1900-01-01';
export const FINANCE_MAX_DATE = '2100-12-31';

export function isIsoDateWithinBounds(
  iso: string,
  minIso: string = FINANCE_MIN_DATE,
  maxIso: string = FINANCE_MAX_DATE
): boolean {
  const value = parseDateKey(iso);
  const min = parseDateKey(minIso);
  const max = parseDateKey(maxIso);
  if (!value || !min || !max) return false;
  return (
    compareCalendarDates(value, min) >= 0 &&
    compareCalendarDates(value, max) <= 0
  );
}

export function parseCreditDayOfMonth(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 31) return null;
  return parsed;
}

/**
 * Parses a positive wallet credit limit via the shared amount parser using the
 * active locale's separators. Rejects operators, whitespace, ambiguous inputs,
 * zero/negative values, and excess fractional digits for the currency.
 */
export function parseWalletCreditLimit(
  raw: string,
  currencyCode: string,
  locale: Locale
): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null;
  const { decimal, grouping } = localeSeparators(locale);
  if (containsAmountOperator(trimmed, decimal, grouping)) return null;
  const minor = parseAmountInputToMinor(
    trimmed,
    currencyCode,
    decimal,
    grouping
  );
  if (minor === null || minor <= 0n) return null;
  return minorToTrimmedDecimalString(
    minor,
    currencyFractionDigits(currencyCode)
  );
}

/**
 * Parses an annual interest rate (0.01..100 inclusive) via shared finance
 * normalization and exact BigInt rational arithmetic. Accepts both `.` and `,`
 * (including leading `.5` / `,5`) and rejects internal whitespace.
 */
export function parseAnnualInterestRate(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null;
  // Rates end at 100, so grouping is disabled and both `.` and `,` are decimal.
  const normalized = normalizeRateInput(trimmed);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const canonical = normalized.startsWith('.') ? `0${normalized}` : normalized;
  const rational = decimalStringToRational(canonical);
  if (rational === null) return null;
  if (rational.num * 100n < rational.den) return null;
  if (rational.num > 100n * rational.den) return null;
  const numeric = Number(canonical);
  return Number.isFinite(numeric) ? numeric : null;
}

export interface WalletFormValidationResult {
  readonly ok: boolean;
  readonly errors: WalletFieldErrors;
  readonly parsedLimit: string | null;
  readonly parsedStatementDate: number | null;
  readonly parsedPaymentDate: number | null;
}

/**
 * Validates all wallet form fields against Flutter rules and server
 * `walletPayloadSchema` (255-char name, 500-char description, supported
 * currency, exact credit limit parsing, and 1..31 billing days).
 */
export function validateWalletFormFields(
  draft: WalletFormDraft,
  locale: Locale
): WalletFormValidationResult {
  const m = getMessages(locale);
  const trimmedName = draft.name.trim();
  const nameError =
    trimmedName.length === 0
      ? m.financeWalletNameRequired
      : trimmedName.length > WALLET_NAME_MAX_LENGTH
        ? m.financeWalletNameTooLong
        : null;

  const descriptionError =
    draft.description.length > WALLET_DESCRIPTION_MAX_LENGTH
      ? m.financeWalletDescriptionTooLong
      : null;

  const currencyError = isSupportedCurrencyCode(draft.currency)
    ? null
    : m.financeWalletCurrencyRequired;

  if (draft.type !== 'CREDIT') {
    const errors: WalletFieldErrors = {
      name: nameError,
      description: descriptionError,
      currency: currencyError,
      limit: null,
      statementDate: null,
      paymentDate: null,
      form: null,
    };
    return {
      ok: !nameError && !descriptionError && !currencyError,
      errors,
      parsedLimit: null,
      parsedStatementDate: null,
      parsedPaymentDate: null,
    };
  }

  const parsedLimit = parseWalletCreditLimit(
    draft.limit,
    draft.currency,
    locale
  );
  const parsedStatementDate = parseCreditDayOfMonth(draft.statementDate);
  const parsedPaymentDate = parseCreditDayOfMonth(draft.paymentDate);

  const limitError =
    parsedLimit === null ? m.financeWalletCreditLimitRequired : null;
  const statementDateError =
    parsedStatementDate === null ? m.financeWalletDateRequired : null;
  const paymentDateError =
    parsedPaymentDate === null ? m.financeWalletDateRequired : null;

  const errors: WalletFieldErrors = {
    name: nameError,
    description: descriptionError,
    currency: currencyError,
    limit: limitError,
    statementDate: statementDateError,
    paymentDate: paymentDateError,
    form: null,
  };

  return {
    ok:
      !nameError &&
      !descriptionError &&
      !currencyError &&
      !limitError &&
      !statementDateError &&
      !paymentDateError,
    errors,
    parsedLimit,
    parsedStatementDate,
    parsedPaymentDate,
  };
}

/**
 * Localizes wallet delete refusals matching Flutter `finance_delete_errors.dart`
 * and server `deleteUnlinkedWallet` (`packages/utils/src/finance/safe-delete.ts`).
 */
export function mapWalletDeleteError(
  error: unknown,
  locale: Locale,
  describeError?: (err: unknown) => string | null | undefined
): string {
  const m = getMessages(locale);
  const code = readErrorCode(error) as WalletDeleteErrorCode | null;
  switch (code) {
    case 'WALLET_HAS_TRANSFERS':
      return m.financeDeleteWalletHasTransfers;
    case 'WALLET_HAS_INVOICES':
      return m.financeDeleteWalletHasInvoices;
    case 'WALLET_HAS_DEBT_PAYMENTS':
      return m.financeDeleteWalletHasDebtPayments;
    case 'WALLET_HAS_SEPAY_EVENTS':
      return m.financeDeleteWalletHasSepayEvents;
    case 'WALLET_IN_USE':
      return m.financeDeleteWalletInUse;
    case 'WALLET_HAS_TRANSACTIONS':
      return m.financeDeleteWalletHasTransactions;
    case 'DELETE_CHECK_FAILED':
      return m.commonSomethingWentWrong;
    default: {
      const described = describeError?.(error)?.trim();
      if (described) return described;
      const msg = readErrorMessage(error);
      return msg && msg !== 'Request failed' ? msg : m.commonSomethingWentWrong;
    }
  }
}

/**
 * Maps server validation/refusal responses (Zod issues array, fieldErrors, or
 * refusal codes) onto individual wallet form fields.
 */
export function extractWalletServerErrors(
  error: unknown,
  locale: Locale,
  describeError?: (err: unknown) => string | null | undefined
): Partial<WalletFieldErrors> {
  const m = getMessages(locale);
  const out: Partial<WalletFieldErrors> = {};
  const code = readErrorCode(error);

  if (code === 'WALLET_BALANCE_HIDDEN') {
    out.form = m.financeWalletBalanceHiddenRefused;
    return out;
  }
  if (code === 'DEFAULT_WALLET_ARCHIVE') {
    out.form = m.financeWalletDefaultArchiveRefused;
    return out;
  }

  for (const [key, message] of readServerFieldEntries(error)) {
    assignWalletFieldError(out, key, message);
  }

  const rawMsg = readErrorMessage(error);
  if (rawMsg && /unsupported currency/i.test(rawMsg) && !out.currency) {
    out.currency = m.financeWalletCurrencyRequired;
  }

  const hasFieldError =
    Boolean(out.name) ||
    Boolean(out.description) ||
    Boolean(out.currency) ||
    Boolean(out.limit) ||
    Boolean(out.statementDate) ||
    Boolean(out.paymentDate);

  if (!hasFieldError) {
    const described = describeError?.(error)?.trim();
    out.form =
      described && described.length > 0
        ? described
        : rawMsg && rawMsg !== 'Request failed'
          ? rawMsg
          : m.commonSomethingWentWrong;
  }

  return out;
}

/** Extracts `[fieldName, message]` pairs from Zod/API error responses. */
export function readServerFieldEntries(
  error: unknown
): readonly (readonly [string, string])[] {
  if (typeof error !== 'object' || error === null) return [];
  const entries: (readonly [string, string])[] = [];
  const rec = error as Record<string, unknown>;

  if (Array.isArray(rec.errors)) {
    for (const issue of rec.errors) {
      if (typeof issue !== 'object' || issue === null) continue;
      const entry = issue as { path?: unknown; message?: unknown };
      const key = Array.isArray(entry.path) ? String(entry.path[0] ?? '') : '';
      const text =
        typeof entry.message === 'string' ? entry.message.trim() : '';
      if (key.length > 0 && text.length > 0) entries.push([key, text]);
    }
  }

  const fieldErrors =
    typeof rec.fieldErrors === 'object' && rec.fieldErrors !== null
      ? (rec.fieldErrors as Record<string, unknown>)
      : typeof rec.errors === 'object' &&
          rec.errors !== null &&
          !Array.isArray(rec.errors) &&
          typeof (rec.errors as { fieldErrors?: unknown }).fieldErrors ===
            'object'
        ? (rec.errors as { fieldErrors: Record<string, unknown> }).fieldErrors
        : null;

  if (fieldErrors) {
    for (const [key, val] of Object.entries(fieldErrors)) {
      const text =
        typeof val === 'string'
          ? val.trim()
          : Array.isArray(val) && typeof val[0] === 'string'
            ? val[0].trim()
            : '';
      if (text.length > 0) entries.push([key, text]);
    }
  }

  return entries;
}

function assignWalletFieldError(
  out: Partial<WalletFieldErrors>,
  key: string,
  message: string
) {
  switch (key) {
    case 'name':
      out.name = message;
      break;
    case 'description':
      out.description = message;
      break;
    case 'currency':
      out.currency = message;
      break;
    case 'limit':
      out.limit = message;
      break;
    case 'statement_date':
    case 'statementDate':
      out.statementDate = message;
      break;
    case 'payment_date':
    case 'paymentDate':
      out.paymentDate = message;
      break;
    default:
      out.form = out.form ?? message;
      break;
  }
}

export function readErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.trim().length > 0
    ? code.trim()
    : null;
}

export function readErrorMessage(error: unknown): string | null {
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof error !== 'object' || error === null) return null;
  const message = (error as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim().length > 0) {
    return message.trim();
  }
  return null;
}
