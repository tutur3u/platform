import type { Locale } from '../../l10n';
import {
  currencyFractionDigits,
  decimalStringToRational,
  minorToTrimmedDecimalString,
  parseAmountInputToMinor,
  parseDecimalToMinorRounded,
} from '../../logic/finance/decimal';
import { localeSeparators } from './financeHelpers';
import type {
  CheckpointFieldErrorDescriber,
  CheckpointFieldErrors,
  CheckpointWalletEntry,
  CheckpointWalletFilter,
  CheckpointWalletSort,
  CheckpointWalletStatus,
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointWallet,
} from './checkpointTypes';

export const CHECKPOINT_BATCH_MAX_ENTRIES = 100;
export const CHECKPOINT_NOTE_MAX_LENGTH = 500;
export const CHECKPOINT_MIN_YEAR = 1900;
export const CHECKPOINT_MAX_YEAR = 2100;

function normalizeCurrency(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Parses a signed checkpoint balance through the shared finance parser into
 * exact BigInt minor units using the active locale's separators. Accepts zero,
 * positive, and negative balances, both `"100,50"` and `"100.50"`, and valid
 * thousands grouping, while rejecting arithmetic operators, whitespace,
 * ambiguous grouped/decimal forms, and excess currency decimals.
 */
export function parseCheckpointBalanceToMinor(
  raw: string,
  currencyCode: string,
  locale: Locale
): bigint | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (/\s/.test(trimmed)) return null;
  if (/[*/]/.test(trimmed)) return null;
  if (/[+-]/.test(trimmed.slice(1))) return null;

  const code = normalizeCurrency(currencyCode);
  if (code.length === 0) return null;

  const { decimal, grouping } = localeSeparators(locale);
  return parseAmountInputToMinor(trimmed, code, decimal, grouping);
}

/**
 * Parses a typed checkpoint balance into a canonical trimmed decimal string
 * using exact BigInt minor units.
 */
export function parseCheckpointBalanceDecimal(
  raw: string,
  currencyCode: string,
  locale: Locale
): string | null {
  const minor = parseCheckpointBalanceToMinor(raw, currencyCode, locale);
  if (minor === null) return null;
  return minorToTrimmedDecimalString(
    minor,
    currencyFractionDigits(currencyCode)
  );
}

/**
 * Computes exact signed variance (`actual - ledger`) in BigInt minor units.
 * Refuses to compute across mismatched currencies.
 */
export function computeCheckpointVarianceMinor(
  actualMinor: bigint,
  actualCurrency: string,
  ledgerDecimal: string,
  ledgerCurrency: string
): bigint | null {
  const left = normalizeCurrency(actualCurrency);
  const right = normalizeCurrency(ledgerCurrency);
  if (left.length === 0 || left !== right) return null;
  const ledgerMinor = parseDecimalToMinorRounded(
    ledgerDecimal,
    currencyFractionDigits(left)
  );
  if (ledgerMinor === null) return null;
  return actualMinor - ledgerMinor;
}

/** Returns true if a decimal string represents exact zero. */
export function isZeroDecimal(raw: string): boolean {
  const rational = decimalStringToRational(raw);
  return rational !== null && rational.num === 0n;
}

/** Returns true if a decimal string represents a strictly negative amount. */
export function isNegativeDecimal(raw: string): boolean {
  const rational = decimalStringToRational(raw);
  return rational !== null && rational.num < 0n;
}

/** Returns true if a decimal string represents a strictly positive amount. */
export function isPositiveDecimal(raw: string): boolean {
  const rational = decimalStringToRational(raw);
  return rational !== null && rational.num > 0n;
}

/**
 * Compares absolute magnitudes of two exact decimal strings without floats.
 * Returns negative if |a| < |b|, 0 if equal, positive if |a| > |b|.
 */
export function compareDecimalMagnitude(a: string, b: string): number {
  const ra = decimalStringToRational(a);
  const rb = decimalStringToRational(b);
  if (ra === null && rb === null) return 0;
  if (ra === null) return -1;
  if (rb === null) return 1;
  const absA = ra.num < 0n ? -ra.num : ra.num;
  const absB = rb.num < 0n ? -rb.num : rb.num;
  const lhs = absA * rb.den;
  const rhs = absB * ra.den;
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}

/**
 * Hue matching Flutter `checkpointVarianceTone`:
 * shortfall (< 0) is red, unexplained surplus (> 0) is orange, balanced (0) is green.
 */
export function checkpointVarianceHue(
  varianceDecimal: string
): 'red' | 'orange' | 'green' {
  if (isNegativeDecimal(varianceDecimal)) return 'red';
  if (isPositiveDecimal(varianceDecimal)) return 'orange';
  return 'green';
}

export function checkpointVarianceTextTone(
  varianceDecimal: string
): 'destructive' | 'orange' | 'green' {
  if (isNegativeDecimal(varianceDecimal)) return 'destructive';
  if (isPositiveDecimal(varianceDecimal)) return 'orange';
  return 'green';
}

export function isCheckpointPending(checkpoint: FinanceCheckpoint): boolean {
  return (
    checkpoint.syncStatus === 'queued' ||
    checkpoint.syncStatus === 'failed' ||
    checkpoint.syncStatus === 'conflict'
  );
}

export function isWalletArchivedWithOverride(
  wallet: FinanceCheckpointWallet,
  archivedOverrides?: Readonly<Record<string, string | null>>
): boolean {
  if (
    archivedOverrides &&
    Object.prototype.hasOwnProperty.call(archivedOverrides, wallet.id)
  ) {
    return archivedOverrides[wallet.id] !== null;
  }
  return Boolean(wallet.archivedAt);
}

export function checkpointWalletStatus(
  latest: FinanceCheckpoint | null
): CheckpointWalletStatus {
  if (latest === null) return 'unchecked';
  return isZeroDecimal(latest.currentVariance) ? 'balanced' : 'mismatched';
}

export function matchesCheckpointWalletFilter(
  entry: CheckpointWalletEntry,
  filter: CheckpointWalletFilter
): boolean {
  if (filter === 'archived') return entry.isArchived;
  if (entry.isArchived) return false;
  switch (filter) {
    case 'all':
      return true;
    case 'mismatched':
      return entry.status === 'mismatched';
    case 'unchecked':
      return entry.status === 'unchecked';
  }
}

export function buildCheckpointWalletEntries(
  wallets: readonly FinanceCheckpointWallet[],
  latestCheckpoints: readonly FinanceCheckpoint[],
  archivedOverrides?: Readonly<Record<string, string | null>>
): CheckpointWalletEntry[] {
  const latestByWallet = new Map<string, FinanceCheckpoint>();
  for (const row of latestCheckpoints) {
    latestByWallet.set(row.walletId, row);
  }
  return wallets.map((wallet) => {
    const latest = latestByWallet.get(wallet.id) ?? null;
    return {
      wallet,
      latest,
      status: checkpointWalletStatus(latest),
      isArchived: isWalletArchivedWithOverride(wallet, archivedOverrides),
    };
  });
}

function compareWalletByName(
  a: CheckpointWalletEntry,
  b: CheckpointWalletEntry
): number {
  const aName = (a.wallet.name ?? '').toLowerCase();
  const bName = (b.wallet.name ?? '').toLowerCase();
  if (aName !== bName) return aName < bName ? -1 : 1;
  return a.wallet.id < b.wallet.id ? -1 : a.wallet.id > b.wallet.id ? 1 : 0;
}

function parseEpochMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Filters and sorts checkpoint wallet entries with exact Flutter parity:
 * - Archived wallets stay out of every filter except `archived`.
 * - `variance` orders largest |currentVariance| first; unchecked wallets last.
 * - `lastChecked` orders never-checked first, then stalest check first.
 * - Ties break by case-insensitive wallet name, then wallet id.
 */
export function visibleCheckpointWallets(
  entries: readonly CheckpointWalletEntry[],
  filter: CheckpointWalletFilter,
  sort: CheckpointWalletSort
): CheckpointWalletEntry[] {
  return entries
    .filter((entry) => matchesCheckpointWalletFilter(entry, filter))
    .sort((a, b) => {
      let order = 0;
      if (sort === 'variance') {
        if (a.latest === null && b.latest === null) {
          order = 0;
        } else if (a.latest === null) {
          order = 1;
        } else if (b.latest === null) {
          order = -1;
        } else {
          order = compareDecimalMagnitude(
            b.latest.currentVariance,
            a.latest.currentVariance
          );
        }
      } else if (sort === 'lastChecked') {
        if (a.latest === null && b.latest === null) {
          order = 0;
        } else if (a.latest === null) {
          order = -1;
        } else if (b.latest === null) {
          order = 1;
        } else {
          order =
            parseEpochMs(a.latest.checkedAt) - parseEpochMs(b.latest.checkedAt);
        }
      }
      return order !== 0 ? order : compareWalletByName(a, b);
    });
}

/** Sorts checkpoints by `checkedAt` descending, then `createdAt` descending. */
export function sortCheckpointsTimeline(
  checkpoints: readonly FinanceCheckpoint[]
): FinanceCheckpoint[] {
  return [...checkpoints].sort((a, b) => {
    const byCheck = parseEpochMs(b.checkedAt) - parseEpochMs(a.checkedAt);
    if (byCheck !== 0) return byCheck;
    return parseEpochMs(b.createdAt) - parseEpochMs(a.createdAt);
  });
}

/** Filters categories to those compatible with the adjustment variance sign. */
export function filterAdjustmentCategories(
  categories: readonly FinanceCheckpointCategoryOption[],
  varianceDecimal: string
): FinanceCheckpointCategoryOption[] {
  const expectsExpense = isNegativeDecimal(varianceDecimal);
  return categories.filter(
    (category) =>
      category.isExpense === null || category.isExpense === expectsExpense
  );
}

/** Checks that an ISO timestamp is a valid Date within Flutter's 1900..2100 local year bounds. */
export function isValidCheckpointIso(iso: string): boolean {
  if (iso.trim().length === 0) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const year = date.getFullYear();
  return year >= CHECKPOINT_MIN_YEAR && year <= CHECKPOINT_MAX_YEAR;
}

export function formatCheckpointDateParts(
  iso: string,
  locale: Locale
): { dateLabel: string; timeLabel: string; dateTimeLabel: string } | null {
  if (!isValidCheckpointIso(iso)) return null;
  const date = new Date(iso);
  const tag = locale === 'vi' ? 'vi-VN' : 'en-US';
  try {
    const dateLabel = new Intl.DateTimeFormat(tag, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date);
    const timeLabel = new Intl.DateTimeFormat(tag, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
    return {
      dateLabel,
      timeLabel,
      dateTimeLabel: `${dateLabel}, ${timeLabel}`,
    };
  } catch {
    const fallback = date.toISOString();
    return {
      dateLabel: fallback.slice(0, 10),
      timeLabel: fallback.slice(11, 16),
      dateTimeLabel: fallback,
    };
  }
}

/** Combines a picked `YYYY-MM-DD` date string with the time from `currentIso`. */
export function mergeDateIntoIso(
  currentIso: string,
  pickedDate: string
): string {
  const trimmed = pickedDate.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return trimmed;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  const base = new Date(currentIso);
  const hours = Number.isNaN(base.getTime()) ? 0 : base.getHours();
  const minutes = Number.isNaN(base.getTime()) ? 0 : base.getMinutes();
  const merged = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    hours,
    minutes,
    0,
    0
  );
  return merged.toISOString();
}

/** Combines a picked `HH:mm` time string with the calendar date from `currentIso`. */
export function mergeTimeIntoIso(
  currentIso: string,
  pickedTime: string
): string {
  const trimmed = pickedTime.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return trimmed;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return trimmed;
  const base = new Date(currentIso);
  if (Number.isNaN(base.getTime())) return trimmed;
  const merged = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hours,
    minutes,
    0,
    0
  );
  return merged.toISOString();
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Extracts field-level server refusals from a callback, structured `fieldErrors`
 * / `field_errors`, or Zod `issues` / `errors` arrays (accepting both
 * snake_case API keys and camelCase client keys).
 */
export function extractCheckpointFieldErrors(
  error: unknown,
  describeFieldErrors?: CheckpointFieldErrorDescriber,
  batchWalletIds?: readonly string[]
): CheckpointFieldErrors {
  const fromCallback = describeFieldErrors?.(error);
  if (fromCallback && Object.keys(fromCallback).length > 0) {
    return fromCallback;
  }
  if (typeof error !== 'object' || error === null) return {};
  const record = error as Record<string, unknown>;

  let actualBalance: string | undefined;
  let checkedAt: string | undefined;
  let note: string | undefined;
  let categoryId: string | undefined;
  let description: string | undefined;
  let entries: string | undefined;
  let form: string | undefined;
  const walletErrors: Record<string, string> = {};

  const raw =
    typeof record.fieldErrors === 'object' && record.fieldErrors !== null
      ? (record.fieldErrors as Record<string, unknown>)
      : typeof record.field_errors === 'object' && record.field_errors !== null
        ? (record.field_errors as Record<string, unknown>)
        : null;

  if (raw) {
    actualBalance =
      asNonEmptyString(raw.actualBalance) ??
      asNonEmptyString(raw.actual_balance);
    checkedAt =
      asNonEmptyString(raw.checkedAt) ?? asNonEmptyString(raw.checked_at);
    note = asNonEmptyString(raw.note);
    categoryId =
      asNonEmptyString(raw.categoryId) ?? asNonEmptyString(raw.category_id);
    description = asNonEmptyString(raw.description);
    entries = asNonEmptyString(raw.entries);
    form = asNonEmptyString(raw.form);

    const walletErrorsRaw =
      typeof raw.walletErrors === 'object' && raw.walletErrors !== null
        ? (raw.walletErrors as Record<string, unknown>)
        : typeof raw.wallet_errors === 'object' && raw.wallet_errors !== null
          ? (raw.wallet_errors as Record<string, unknown>)
          : null;
    if (walletErrorsRaw) {
      for (const [walletId, message] of Object.entries(walletErrorsRaw)) {
        const text = asNonEmptyString(message);
        if (text) walletErrors[walletId] = text;
      }
    }
  }

  const issueList = Array.isArray(record.issues)
    ? record.issues
    : Array.isArray(record.errors)
      ? record.errors
      : null;

  if (issueList) {
    for (const item of issueList) {
      if (typeof item !== 'object' || item === null) continue;
      const issue = item as { path?: unknown; message?: unknown };
      const text = asNonEmptyString(issue.message);
      if (!text) continue;
      const path = Array.isArray(issue.path) ? issue.path : [];
      const first = path.length > 0 ? String(path[0]) : '';
      switch (first) {
        case 'actual_balance':
        case 'actualBalance':
          actualBalance = actualBalance ?? text;
          break;
        case 'checked_at':
        case 'checkedAt':
          checkedAt = checkedAt ?? text;
          break;
        case 'note':
          note = note ?? text;
          break;
        case 'category_id':
        case 'categoryId':
          categoryId = categoryId ?? text;
          break;
        case 'description':
          description = description ?? text;
          break;
        case 'entries': {
          const rawIdx = path[1];
          const index =
            typeof rawIdx === 'number'
              ? rawIdx
              : typeof rawIdx === 'string' && /^\d+$/.test(rawIdx)
                ? Number.parseInt(rawIdx, 10)
                : -1;
          const walletId =
            index >= 0 && batchWalletIds ? batchWalletIds[index] : undefined;
          if (walletId) {
            walletErrors[walletId] = walletErrors[walletId] ?? text;
          } else {
            entries = entries ?? text;
          }
          break;
        }
        default:
          form = form ?? text;
          break;
      }
    }
  }

  return {
    actualBalance,
    checkedAt,
    note,
    categoryId,
    description,
    entries,
    walletErrors:
      Object.keys(walletErrors).length > 0 ? walletErrors : undefined,
    form,
  };
}

export function hasAnyFieldError(errors: CheckpointFieldErrors): boolean {
  return Boolean(
    errors.actualBalance ||
    errors.checkedAt ||
    errors.note ||
    errors.categoryId ||
    errors.description ||
    errors.entries ||
    (errors.walletErrors && Object.keys(errors.walletErrors).length > 0)
  );
}

/** Detects HTTP 409 optimistic concurrency conflict on checkpoint review toggle. */
export function isReviewConflictError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  return record.statusCode === 409 || record.status === 409;
}
