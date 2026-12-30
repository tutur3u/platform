import type { Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
  parseAmountInputToMinor,
} from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  currencySymbol,
  decimalStringToRational,
  formatMinorMoney,
  MASKED_AMOUNT,
  minorToDecimalString,
  minorToTrimmedDecimalString,
  rationalToMinorExact,
  UNICODE_MINUS,
} from '../../logic/finance/decimal';
import { parseHttpUrl } from '../../logic/shared/url';
import { normalizeRateInput } from './financeHelpers';
import type {
  BillSplitBalanceRow,
  BillSplitComputedShare,
  BillSplitLedger,
  BillSplitProofAttachment,
  BillSplitProofContentType,
  BillSplitProofInput,
  BillSplitTransferRow,
} from './splitTypes';

function separatorsForLocale(locale: Locale): {
  readonly decimal: string;
  readonly grouping: string;
} {
  return locale === 'vi'
    ? { decimal: ',', grouping: '.' }
    : { decimal: '.', grouping: ',' };
}

/** Lexicographical ID comparator matching packages/finance-core/src/bill-splitting/money.ts. */
export function compareBillSplitId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export const MAX_BILL_SPLIT_MINOR = 9007199254740991n;
export const BILL_SPLIT_MAX_PEOPLE = 100;
export const BILL_SPLIT_TITLE_MAX_LENGTH = 120;
export const BILL_SPLIT_AMOUNT_MAX_LENGTH = 24;
export const BILL_SPLIT_COMMENT_MAX_LENGTH = 2000;
export const BILL_SPLIT_PROOF_MAX_BYTES = 262144;
export const BILL_SPLIT_BASIS_POINTS_TOTAL = 10000n;
export const DEFAULT_BILL_SPLIT_ORIGIN = 'https://tuturuuu.com';

export function normalizeCurrencyCode(code: string): string {
  return code.trim().toUpperCase();
}

export function currenciesMatch(left: string, right: string): boolean {
  const a = normalizeCurrencyCode(left);
  const b = normalizeCurrencyCode(right);
  return a.length > 0 && a === b;
}

/**
 * Generates a RFC 4122 UUIDv4 string for idempotent bill split and activity
 * submissions.
 */
export function newBillSplitUuid(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseBillSplitMinor(
  raw: string,
  currencyCode: string,
  locale: Locale,
  minorDigits?: number
): bigint | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const { decimal, grouping } = separatorsForLocale(locale);
  const digits = currencyMinorDigitsForSplit(currencyCode, minorDigits);
  const normalized = normalizeAmountInput(trimmed, decimal, grouping, digits);
  if (normalized.length === 0 || !/^[0-9.]+$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, digits)) return null;
  if (digits === currencyFractionDigits(currencyCode)) {
    return parseAmountInputToMinor(trimmed, currencyCode, decimal, grouping);
  }
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.endsWith('.')
      ? normalized.slice(0, -1)
      : normalized;
  const rational = decimalStringToRational(canonical);
  if (rational === null) return null;
  return rationalToMinorExact(rational, digits);
}

/**
 * Parses a positive bill split total or settlement payment amount into exact
 * BigInt minor units via the shared amount expression reader. Rejects zero,
 * negative, non-numeric, ambiguous, excess-precision, and values above
 * MAX_SAFE_INTEGER.
 */
export function parseBillSplitPositiveMinor(
  raw: string,
  currencyCode: string,
  locale: Locale,
  minorDigits?: number
): bigint | null {
  const minor = parseBillSplitMinor(raw, currencyCode, locale, minorDigits);
  if (minor === null || minor <= 0n || minor > MAX_BILL_SPLIT_MINOR) {
    return null;
  }
  return minor;
}

/**
 * Parses a non-negative exact attendee share into exact BigInt minor units
 * via the shared amount expression reader. Allows 0 (matching Flutter bill
 * split tests).
 */
export function parseBillSplitShareMinor(
  raw: string,
  currencyCode: string,
  locale: Locale,
  minorDigits?: number
): bigint | null {
  const minor = parseBillSplitMinor(raw, currencyCode, locale, minorDigits);
  if (minor === null || minor < 0n || minor > MAX_BILL_SPLIT_MINOR) {
    return null;
  }
  return minor;
}

/**
 * Parses a non-negative percentage share (0..100, up to 2 decimal places) into
 * exact BigInt basis points (0n..10000n) via the shared amount reader without
 * grouping. Accepts both `"25,25"` and `"25.25"`.
 */
export function parseBillSplitBasisPoints(
  raw: string,
  _locale: Locale
): bigint | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed) || /[+\-*/]/.test(trimmed)) {
    return null;
  }
  const normalized = normalizeRateInput(trimmed);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.endsWith('.')
      ? normalized.slice(0, -1)
      : normalized;
  const rational = decimalStringToRational(canonical);
  if (rational === null) return null;
  const bp = rationalToMinorExact(rational, 2);
  if (bp === null || bp < 0n || bp > BILL_SPLIT_BASIS_POINTS_TOTAL) {
    return null;
  }
  return bp;
}

function groupIntegerDigits(digits: string, separator: string): string {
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
 * Formats integer minor units using the bill split's explicit `minorDigits`
 * (0..4), falling back to `formatMinorMoney` whenever `minorDigits` matches
 * the currency's ISO fraction digits.
 */
export function formatBillSplitMinor(
  minor: bigint,
  currencyCode: string,
  minorDigits?: number,
  options: { readonly signed?: boolean; readonly showAmounts?: boolean } = {}
): string {
  const { signed = false, showAmounts = true } = options;
  if (!showAmounts) return MASKED_AMOUNT;

  const code = normalizeCurrencyCode(currencyCode);
  const digits = currencyMinorDigitsForSplit(code, minorDigits);
  if (digits === currencyFractionDigits(code)) {
    return formatMinorMoney(minor, code, { signed, showAmounts: true });
  }

  const absMinor = minor < 0n ? -minor : minor;
  const fixedAbs = minorToDecimalString(absMinor, digits);
  const dot = fixedAbs.indexOf('.');
  const intDigits = dot === -1 ? fixedAbs : fixedAbs.slice(0, dot);
  const fracDigits = dot === -1 ? '' : fixedAbs.slice(dot + 1);
  const sign =
    minor === 0n ? '' : minor < 0n ? UNICODE_MINUS : signed ? '+' : '';

  if (code === 'VND') {
    const grouped = groupIntegerDigits(intDigits, '.');
    const numberPart = digits > 0 ? `${grouped},${fracDigits}` : grouped;
    return `${sign}${numberPart} \u20ab`;
  }

  const groupedInt = groupIntegerDigits(intDigits, ',');
  const numberPart = digits > 0 ? `${groupedInt}.${fracDigits}` : groupedInt;
  const symbol = currencySymbol(code);
  const needsSpace = symbol === code;
  return `${sign}${symbol}${needsSpace ? ' ' : ''}${numberPart}`;
}

/** Formats exact BigInt basis points (e.g. 2525n -> "25.25%", 1000n -> "10%"). */
export function formatBasisPoints(basisPoints: bigint): string {
  const abs = basisPoints < 0n ? -basisPoints : basisPoints;
  const text = minorToTrimmedDecimalString(abs, 2);
  return `${basisPoints < 0n ? '\u2212' : ''}${text}%`;
}

/**
 * Splits `totalMinor` equally across `attendeeIds` using exact BigInt division.
 * Remainder smallest units go one each to the lexicographically smallest
 * `participantId`s (matching `distribute` in `packages/finance-core/src/bill-splitting/money.ts`)
 * so the sum of all shares ALWAYS equals `totalMinor` and matches the server.
 */
export function computeEqualShares(
  totalMinor: bigint,
  attendeeIds: readonly string[]
): readonly BillSplitComputedShare[] {
  if (totalMinor <= 0n || attendeeIds.length === 0) return [];
  const count = BigInt(attendeeIds.length);
  const base = totalMinor / count;
  const remainder = totalMinor % count;
  const carriers = new Set<string>(
    [...attendeeIds].sort(compareBillSplitId).slice(0, Number(remainder))
  );
  return attendeeIds.map((participantId) => {
    const extra = carriers.has(participantId) ? 1n : 0n;
    return {
      participantId,
      amountMinor: base + extra,
      carriesRemainder: extra > 0n,
      remainderMinor: extra,
    };
  });
}

export interface ExactShareValidationResult {
  readonly ok: boolean;
  readonly shares: readonly BillSplitComputedShare[];
  readonly sumMinor: bigint;
  /** Signed difference `sumMinor - totalMinor` (negative = short, positive = over). */
  readonly diffMinor: bigint;
  readonly invalidIds: readonly string[];
}

/**
 * Validates exact attendee share inputs against `totalMinor` using exact BigInt
 * sums (zero floating-point arithmetic).
 */
export function computeExactShares(
  totalMinor: bigint,
  attendeeIds: readonly string[],
  rawInputs: Readonly<Record<string, string>>,
  currencyCode: string,
  locale: Locale,
  minorDigits?: number
): ExactShareValidationResult {
  const shares: BillSplitComputedShare[] = [];
  const invalidIds: string[] = [];
  let sumMinor = 0n;

  for (const participantId of attendeeIds) {
    const parsed = parseBillSplitShareMinor(
      rawInputs[participantId] ?? '',
      currencyCode,
      locale,
      minorDigits
    );
    if (parsed === null) {
      invalidIds.push(participantId);
    } else {
      sumMinor += parsed;
      shares.push({
        participantId,
        amountMinor: parsed,
        carriesRemainder: false,
        remainderMinor: 0n,
      });
    }
  }

  const diffMinor = sumMinor - totalMinor;
  const ok =
    totalMinor > 0n &&
    attendeeIds.length > 0 &&
    invalidIds.length === 0 &&
    diffMinor === 0n;

  return {
    ok,
    shares: ok ? shares : [],
    sumMinor,
    diffMinor,
    invalidIds,
  };
}

export interface PercentageShareValidationResult {
  readonly ok: boolean;
  readonly shares: readonly BillSplitComputedShare[];
  readonly sumBasisPoints: bigint;
  /** Signed difference `sumBasisPoints - 10000n` (negative = short, positive = over). */
  readonly diffBasisPoints: bigint;
  readonly invalidIds: readonly string[];
}

/**
 * Validates percentage attendee share inputs (must sum to exact 10000n basis
 * points = 100.00%) and allocates `totalMinor` using exact BigInt largest-
 * remainder distribution so shares ALWAYS sum to `totalMinor` with explicit
 * leftover-unit markers.
 */
export function computePercentageShares(
  totalMinor: bigint,
  attendeeIds: readonly string[],
  rawInputs: Readonly<Record<string, string>>,
  locale: Locale
): PercentageShareValidationResult {
  const parsedRows: { participantId: string; bp: bigint; index: number }[] = [];
  const invalidIds: string[] = [];
  let sumBasisPoints = 0n;

  attendeeIds.forEach((participantId, index) => {
    const parsed = parseBillSplitBasisPoints(
      rawInputs[participantId] ?? '',
      locale
    );
    if (parsed === null) {
      invalidIds.push(participantId);
    } else {
      sumBasisPoints += parsed;
      parsedRows.push({ participantId, bp: parsed, index });
    }
  });

  const diffBasisPoints = sumBasisPoints - BILL_SPLIT_BASIS_POINTS_TOTAL;
  const ok =
    totalMinor > 0n &&
    attendeeIds.length > 0 &&
    invalidIds.length === 0 &&
    diffBasisPoints === 0n;

  if (!ok) {
    return {
      ok: false,
      shares: [],
      sumBasisPoints,
      diffBasisPoints,
      invalidIds,
    };
  }

  let floorSum = 0n;
  const provisional = parsedRows.map((row) => {
    const numerator = totalMinor * row.bp;
    const floorAmount = numerator / BILL_SPLIT_BASIS_POINTS_TOTAL;
    const rem = numerator % BILL_SPLIT_BASIS_POINTS_TOTAL;
    floorSum += floorAmount;
    return {
      participantId: row.participantId,
      bp: row.bp,
      index: row.index,
      floorAmount,
      rem,
    };
  });

  const leftover = totalMinor - floorSum;
  const ranked = [...provisional].sort((a, b) => {
    if (a.rem !== b.rem) return b.rem > a.rem ? 1 : -1;
    return compareBillSplitId(a.participantId, b.participantId);
  });
  const carriers = new Set<string>(
    ranked.slice(0, Number(leftover)).map((item) => item.participantId)
  );

  const shares: BillSplitComputedShare[] = provisional.map((item) => {
    const extra = carriers.has(item.participantId) ? 1n : 0n;
    return {
      participantId: item.participantId,
      amountMinor: item.floorAmount + extra,
      carriesRemainder: extra > 0n,
      remainderMinor: extra,
      basisPoints: item.bp,
    };
  });

  return {
    ok: true,
    shares,
    sumBasisPoints,
    diffBasisPoints: 0n,
    invalidIds: [],
  };
}

/**
 * Computes exact BigInt net balances and greedy minimal settlement transfers
 * for a single-currency bill split. Returns null if currencies mismatch or
 * shares do not sum exactly to totalMinor.
 */
export function computeBillSplitLedger(params: {
  readonly splitCurrency: string;
  readonly expenseCurrency: string;
  readonly totalMinor: bigint;
  readonly payerId: string;
  readonly participantIds: readonly string[];
  readonly shares: readonly BillSplitComputedShare[];
}): BillSplitLedger | null {
  if (!currenciesMatch(params.splitCurrency, params.expenseCurrency)) {
    return null;
  }
  if (params.totalMinor <= 0n || params.shares.length === 0) return null;

  let shareSum = 0n;
  const owedById = new Map<string, BillSplitComputedShare>();
  for (const share of params.shares) {
    if (share.amountMinor < 0n) return null;
    shareSum += share.amountMinor;
    owedById.set(share.participantId, share);
  }
  if (shareSum !== params.totalMinor) return null;

  const balances: BillSplitBalanceRow[] = params.participantIds.map((id) => {
    const paid = id === params.payerId ? params.totalMinor : 0n;
    const share = owedById.get(id);
    const owed = share ? share.amountMinor : 0n;
    return {
      participantId: id,
      amountMinor: paid - owed,
      carriesRemainder: share?.carriesRemainder ?? false,
      remainderMinor: share?.remainderMinor ?? 0n,
    };
  });

  const debtors: { id: string; amount: bigint }[] = [];
  const creditors: { id: string; amount: bigint }[] = [];
  for (const row of balances) {
    if (row.amountMinor < 0n) {
      debtors.push({ id: row.participantId, amount: -row.amountMinor });
    } else if (row.amountMinor > 0n) {
      creditors.push({ id: row.participantId, amount: row.amountMinor });
    }
  }

  const transfers: BillSplitTransferRow[] = [];
  let d = 0;
  let c = 0;
  while (d < debtors.length && c < creditors.length) {
    const debtor = debtors[d]!;
    const creditor = creditors[c]!;
    const pay =
      debtor.amount < creditor.amount ? debtor.amount : creditor.amount;
    if (pay > 0n) {
      transfers.push({
        from: debtor.id,
        to: creditor.id,
        amountMinor: pay,
      });
    }
    debtor.amount -= pay;
    creditor.amount -= pay;
    if (debtor.amount === 0n) d += 1;
    if (creditor.amount === 0n) c += 1;
  }

  return {
    balances,
    settlement: {
      optimal: true,
      transfers,
    },
  };
}

/**
 * Validates an uploaded proof image against Flutter's exact constraints:
 * PNG, JPEG, or WebP only, non-empty, and at most 256 KB (262144 bytes).
 */
export function validateBillSplitProof(
  input: BillSplitProofInput
): BillSplitProofAttachment | null {
  if (
    !Number.isFinite(input.sizeBytes) ||
    input.sizeBytes <= 0 ||
    input.sizeBytes > BILL_SPLIT_PROOF_MAX_BYTES
  ) {
    return null;
  }
  const trimmedBase64 = input.base64.trim();
  if (trimmedBase64.length === 0) return null;

  const resolvedType = resolveProofContentType(
    input.fileName,
    input.contentType
  );
  if (resolvedType === null) return null;

  return {
    fileName: input.fileName.trim() || 'proof',
    contentType: resolvedType,
    sizeBytes: input.sizeBytes,
    base64: trimmedBase64,
  };
}

function resolveProofContentType(
  fileName: string,
  contentType?: string | null
): BillSplitProofContentType | null {
  const ext = fileName.trim().split('.').pop()?.toLowerCase() ?? '';
  const fromExt: BillSplitProofContentType | null =
    ext === 'png'
      ? 'image/png'
      : ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
          ? 'image/webp'
          : null;

  if (contentType && contentType.trim().length > 0) {
    const normalized = contentType.trim().toLowerCase();
    if (
      normalized !== 'image/png' &&
      normalized !== 'image/jpeg' &&
      normalized !== 'image/webp'
    ) {
      return null;
    }
    if (fromExt !== null && fromExt !== normalized) return null;
    return normalized;
  }
  return fromExt;
}

/**
 * Builds the signed-in bill split share URL and verifies it through the shared
 * URL parser (`parseHttpUrl`), allowing `https:` only.
 */
export function buildBillSplitShareUrl(params: {
  readonly origin?: string;
  readonly locale: Locale;
  readonly workspaceId: string;
  readonly splitId: string;
  readonly participantId?: string | null;
  readonly settlement?: boolean;
}): string | null {
  const baseOrigin = (params.origin ?? DEFAULT_BILL_SPLIT_ORIGIN)
    .trim()
    .replace(/\/+$/, '');
  const parsedOrigin = parseHttpUrl(baseOrigin);
  if (parsedOrigin === null || parsedOrigin.scheme !== 'https') {
    return null;
  }

  const ws = params.workspaceId.trim();
  const split = params.splitId.trim();
  if (ws.length === 0 || split.length === 0) return null;

  const segments = [
    encodeURIComponent(params.locale),
    encodeURIComponent(ws),
    'finance',
    'bill-splits',
    encodeURIComponent(split),
  ];

  const participant = params.participantId?.trim();
  if (participant && participant.length > 0) {
    segments.push('participants', encodeURIComponent(participant));
  } else if (params.settlement) {
    segments.push('settlement');
  }

  const candidate = `${baseOrigin}/${segments.join('/')}`;
  const verified = parseHttpUrl(candidate);
  if (verified === null || verified.scheme !== 'https') return null;
  return verified.href;
}

export function currencyMinorDigitsForSplit(
  currencyCode: string,
  explicitDigits?: number
): number {
  if (
    typeof explicitDigits === 'number' &&
    Number.isInteger(explicitDigits) &&
    explicitDigits >= 0 &&
    explicitDigits <= 4
  ) {
    return explicitDigits;
  }
  return currencyFractionDigits(currencyCode);
}
