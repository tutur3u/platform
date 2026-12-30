import { parseAmountInputToMinor } from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  minorToDecimalString,
  minorToTrimmedDecimalString,
} from '../../logic/finance/decimal';
import type {
  FinanceImportOutcome,
  FinanceImportWalletRef,
  MoneyLoverCurrencySummary,
  MoneyLoverDelimiter,
  MoneyLoverFileError,
  MoneyLoverImportRowPayload,
  MoneyLoverParsedRow,
  MoneyLoverParseResult,
  MoneyLoverRowError,
} from './reportTypes';

export const MONEY_LOVER_MAX_ROWS = 10_000;
export const MONEY_LOVER_MAX_BYTES = 5 * 1024 * 1024;
export const MONEY_LOVER_COLUMN_COUNT = 7;

const CURRENCY_CODE_PATTERN = /^[A-Za-z]{3}$/;
const PLAIN_SIGNED_NUMBER_PATTERN = /^[+-]?[\d.,]+$/;
// Matches SUPPORTED_CURRENCIES in packages/utils/src/currencies.ts accepted by
// parseMoneyLoverCurrency on the server import route.
const SUPPORTED_IMPORT_CURRENCIES = new Set([
  'AED',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'INR',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'SAR',
  'SEK',
  'SGD',
  'THB',
  'TWD',
  'USD',
  'VND',
  'ZAR',
]);

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Parses an imported Money Lover amount string through the shared exact reader
 * (`parseAmountInputToMinor`). Because import files carry no locale, both EN
 * (`.` decimal, `,` grouping) and VI (`,` decimal, `.` grouping) readings must
 * succeed and agree so ambiguous strings that could mean a thousandth of
 * themselves are refused rather than guessed. Enforces the server's
 * `Number.MAX_SAFE_INTEGER` ceiling.
 */
export function parseImportedMoneyAmount(
  raw: string,
  currencyCode: string
): { readonly minor: bigint; readonly canonical: string } | null {
  const cleaned = raw.trim().replace(/[\s\u00A0\u202F]/g, '');
  if (cleaned.length === 0 || !PLAIN_SIGNED_NUMBER_PATTERN.test(cleaned)) {
    return null;
  }

  const enMinor = parseAmountInputToMinor(cleaned, currencyCode, '.', ',');
  if (enMinor === null) return null;
  const viMinor = parseAmountInputToMinor(cleaned, currencyCode, ',', '.');
  if (viMinor === null || enMinor !== viMinor) return null;

  const digits = currencyFractionDigits(currencyCode);
  const canonical = minorToTrimmedDecimalString(enMinor, digits);
  const numeric = Number(canonical);
  if (
    !Number.isFinite(numeric) ||
    Math.abs(numeric) > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }
  return { minor: enMinor, canonical };
}

/** Strips internal `rowNumber` and `minor` (`bigint`) fields for the server JSON payload. */
export function toMoneyLoverApiRow(
  row: MoneyLoverParsedRow
): MoneyLoverImportRowPayload {
  return {
    id: row.id,
    date: row.date,
    category: row.category,
    amount: row.amount,
    currency: row.currency,
    note: row.note,
    wallet: row.wallet,
  };
}

/** Validates DD/MM/YYYY calendar date without rolling invalid days (e.g. 31/02/2026) into another month. */
export function isValidMoneyLoverDate(value: string): boolean {
  const parts = value.split('/');
  if (parts.length !== 3) return false;
  if (!parts.every((part) => /^\d+$/.test(part))) return false;
  const day = Number.parseInt(parts[0]!, 10);
  const month = Number.parseInt(parts[1]!, 10);
  const year = Number.parseInt(parts[2]!, 10);
  if (
    year < 1000 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

interface RawRecord {
  readonly rowNumber: number;
  readonly cells: readonly string[];
}

function tokenizeDelimitedRecords(
  rawText: string,
  delimiter: MoneyLoverDelimiter
): {
  readonly records: readonly RawRecord[];
  readonly error: MoneyLoverFileError | null;
} {
  const text = rawText.replace(/^\uFEFF/, '');
  const records: RawRecord[] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  let closedQuote = false;
  let recordStartLine = 1;
  let currentLine = 1;

  const pushField = () => {
    record.push(cell.trim());
    cell = '';
    closedQuote = false;
  };

  const endRow = (): MoneyLoverFileError | null => {
    pushField();
    if (record.some((value) => value.length > 0)) {
      records.push({ rowNumber: recordStartLine, cells: record });
      if (records.length > MONEY_LOVER_MAX_ROWS + 1) {
        return 'too-many-rows';
      }
    }
    record = [];
    recordStartLine = currentLine + 1;
    return null;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') {
        if (ch === '\n') currentLine += 1;
        cell += ch;
      } else if (i + 1 < text.length && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = false;
        closedQuote = true;
      }
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\r' || ch === '\n') {
      const err = endRow();
      if (err) return { records: [], error: err };
      if (ch === '\r' && i + 1 < text.length && text[i + 1] === '\n') {
        i += 1;
      }
      currentLine += 1;
      recordStartLine = currentLine;
    } else if (ch === '"' && cell.length === 0 && !closedQuote) {
      quoted = true;
    } else if (closedQuote && ch !== ' ') {
      return { records: [], error: 'malformed-quotes' };
    } else if (!closedQuote) {
      cell += ch;
    }
  }

  if (quoted) {
    return { records: [], error: 'malformed-quotes' };
  }
  if (record.length > 0 || cell.length > 0 || closedQuote) {
    const err = endRow();
    if (err) return { records: [], error: err };
  }

  return { records, error: null };
}

/**
 * Parses and validates a Money Lover export file for preview before confirmation:
 * - Enforces 5 MB and 10,000-row limits
 * - Parses amounts via `parseImportedMoneyAmount` (shared exact BigInt parser)
 * - Reports every unreadable row with its 1-based file row number and reason
 * - Checks wallet/currency matching when workspace `wallets` are provided
 * - Aggregates preview totals per currency without ever mixing currencies
 */
export function parseMoneyLoverImport(
  content: string,
  delimiter: MoneyLoverDelimiter,
  options: {
    readonly byteLength?: number;
    readonly wallets?: readonly FinanceImportWalletRef[];
  } = {}
): MoneyLoverParseResult {
  const bytes = options.byteLength ?? utf8ByteLength(content);
  if (bytes > MONEY_LOVER_MAX_BYTES) {
    return emptyParseResult('too-large');
  }

  const tokenized = tokenizeDelimitedRecords(content, delimiter);
  if (tokenized.error !== null) {
    return emptyParseResult(tokenized.error);
  }

  if (tokenized.records.length === 0) {
    return emptyParseResult('empty');
  }

  const [header, ...dataRecords] = tokenized.records;
  if (
    !header ||
    header.cells.length !== MONEY_LOVER_COLUMN_COUNT ||
    dataRecords.length === 0
  ) {
    return emptyParseResult('invalid-header');
  }

  const walletsByName = new Map<string, (string | null)[]>();
  const checkWallets = options.wallets !== undefined;
  if (options.wallets) {
    for (const wallet of options.wallets) {
      const key = wallet.name.trim().toLowerCase();
      if (key.length === 0) continue;
      const list = walletsByName.get(key) ?? [];
      list.push(wallet.currency ? wallet.currency.trim().toUpperCase() : null);
      walletsByName.set(key, list);
    }
  }

  const validRows: MoneyLoverParsedRow[] = [];
  const invalidRows: MoneyLoverRowError[] = [];
  let hasWalletMismatch = false;
  const currencyTotals = new Map<string, { count: number; netMinor: bigint }>();

  for (const record of dataRecords) {
    const { rowNumber, cells } = record;
    if (cells.length !== MONEY_LOVER_COLUMN_COUNT) {
      invalidRows.push({ rowNumber, reason: 'columns' });
      continue;
    }

    const [
      id = '',
      date = '',
      category = '',
      rawAmount = '',
      rawCurrency = '',
      note = '',
      wallet = '',
    ] = cells;

    if (!isValidMoneyLoverDate(date)) {
      invalidRows.push({ rowNumber, reason: 'date' });
      continue;
    }
    if (category.length === 0) {
      invalidRows.push({ rowNumber, reason: 'category' });
      continue;
    }
    if (
      !CURRENCY_CODE_PATTERN.test(rawCurrency) ||
      !SUPPORTED_IMPORT_CURRENCIES.has(rawCurrency.toUpperCase())
    ) {
      invalidRows.push({ rowNumber, reason: 'currency' });
      continue;
    }
    const currency = rawCurrency.toUpperCase();
    const parsedAmount = parseImportedMoneyAmount(rawAmount, currency);
    if (parsedAmount === null) {
      invalidRows.push({ rowNumber, reason: 'amount' });
      continue;
    }
    if (wallet.length === 0) {
      invalidRows.push({ rowNumber, reason: 'wallet' });
      continue;
    }

    if (checkWallets) {
      const matched = walletsByName.get(wallet.toLowerCase());
      if (!matched || matched.length !== 1 || matched[0] !== currency) {
        hasWalletMismatch = true;
        invalidRows.push({ rowNumber, reason: 'wallet-mismatch' });
        continue;
      }
    }

    validRows.push({
      rowNumber,
      id,
      date,
      category,
      amount: parsedAmount.canonical,
      minor: parsedAmount.minor,
      currency,
      note,
      wallet,
    });

    const acc = currencyTotals.get(currency) ?? { count: 0, netMinor: 0n };
    acc.count += 1;
    acc.netMinor += parsedAmount.minor;
    currencyTotals.set(currency, acc);
  }

  const totalsByCurrency: MoneyLoverCurrencySummary[] = Array.from(
    currencyTotals.entries()
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, acc]) => ({
      currency,
      rowCount: acc.count,
      netAmount: minorToDecimalString(
        acc.netMinor,
        currencyFractionDigits(currency)
      ),
      netMinor: acc.netMinor,
    }));

  return {
    fileError: null,
    validRows,
    invalidRows,
    hasWalletMismatch,
    totalsByCurrency,
  };
}

function emptyParseResult(
  fileError: MoneyLoverFileError
): MoneyLoverParseResult {
  return {
    fileError,
    validRows: [],
    invalidRows: [],
    hasWalletMismatch: false,
    totalsByCurrency: [],
  };
}

/**
 * Resolves the exact 1-based file row numbers that were saved on partial failure.
 * Uses explicit `savedRowNumbers` when reported by the backend, otherwise derives
 * them from submitted `validRows` minus `failedRows` when the counts reconcile.
 */
export function resolveSavedRowNumbers(
  submittedRows: readonly MoneyLoverParsedRow[],
  outcome: FinanceImportOutcome
): readonly number[] | null {
  if (outcome.savedRowNumbers) {
    return [...outcome.savedRowNumbers].sort((a, b) => a - b);
  }
  if (outcome.imported === 0) {
    return [];
  }
  if (outcome.failedRows && outcome.failedRows.length > 0) {
    const failedSet = new Set(outcome.failedRows.map((item) => item.rowNumber));
    const saved = submittedRows
      .filter((row) => !failedSet.has(row.rowNumber))
      .map((row) => row.rowNumber)
      .sort((a, b) => a - b);
    if (saved.length === outcome.imported) {
      return saved;
    }
  }
  if (outcome.errors === 0 && outcome.imported === submittedRows.length) {
    return submittedRows.map((row) => row.rowNumber).sort((a, b) => a - b);
  }
  return null;
}
