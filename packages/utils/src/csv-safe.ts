// Formula-injection guard (OWASP CSV injection) for every CSV and XLSX export
// of user-entered text. Excel, LibreOffice and Google Sheets evaluate a cell
// whose first meaningful character is = + - @ (or the full-width ＝ ＋ － ＠),
// TAB, CR or LF as a formula. Leading whitespace, NBSP, BOM and other
// invisible control or format characters do not stop that, so they are
// skipped before the trigger is checked. Only text is escaped: numbers,
// booleans and dates keep their type, so negative amounts stay numeric.
// Arrays and objects are turned into text first (see `normalizeSpreadsheetCell`)
// because SheetJS reads an array cell or an `{ f }` object as a formula and
// exceljs reads `{ formula }` the same way.
//
// Framework independent: no React, Next.js, papaparse or SheetJS imports.

/**
 * Matches text a spreadsheet would run as a formula. Mirrored verbatim in
 * `packages/realtime/src/meet/csv-cell.ts`; `scripts/check-csv-export-safety.js`
 * fails when the two drift.
 */
export const SPREADSHEET_FORMULA_TRIGGER =
  /^[\s\u00a0\ufeff\p{Cc}\p{Cf}]*[=+\-@\t\r\n\uff1d\uff0b\uff0d\uff20]/u;

/** True when `text` would be evaluated as a formula by a spreadsheet. */
export function isSpreadsheetFormula(text: string): boolean {
  return SPREADSHEET_FORMULA_TRIGGER.test(text);
}

/** Cell values a spreadsheet writer keeps as typed scalars. */
export type SpreadsheetScalar =
  | string
  | number
  | boolean
  | bigint
  | Date
  | null
  | undefined;

function isSpreadsheetScalar(value: unknown): value is SpreadsheetScalar {
  return (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    value instanceof Date
  );
}

function arrayItemText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (Array.isArray(value)) return value.map(arrayItemText).join(', ');
  if (isSpreadsheetScalar(value)) return String(value);
  return objectText(value);
}

function objectText(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    if (typeof json === 'string') return json;
  } catch {
    // Circular structures and BigInt members cannot be JSON-encoded.
  }
  return Object.prototype.toString.call(value);
}

/**
 * Turn a cell value into something a spreadsheet writer stores as a plain
 * value. Strings, numbers, booleans, bigints, dates, `null` and `undefined`
 * are returned unchanged. Every other value becomes text:
 *
 * - an array is flattened depth-first and its items joined with `", "`;
 *   `null`/`undefined` items become empty text, dates become ISO timestamps
 *   and objects become JSON, so `['a', ['b', null]]` is `"a, b, "`;
 * - any other object (including `{ f: '...' }`, `{ t: 'n', v: 1 }` and
 *   `{ formula: '...' }`) becomes its `JSON.stringify` text, or its
 *   `Object.prototype.toString` tag when it cannot be JSON-encoded.
 *
 * The text still needs `escapeSpreadsheetFormula`; every helper in this
 * module applies both steps.
 */
export function normalizeSpreadsheetCell(value: unknown): SpreadsheetScalar {
  if (isSpreadsheetScalar(value)) return value;
  if (Array.isArray(value)) return value.map(arrayItemText).join(', ');
  return objectText(value);
}

/**
 * Prefix a formula-leading string with an apostrophe so spreadsheets read it
 * as text. Arrays and objects are first turned into text with
 * `normalizeSpreadsheetCell`; other values are returned unchanged.
 */
export function escapeSpreadsheetFormula<T>(value: T): T | string {
  const cell = normalizeSpreadsheetCell(value);
  if (typeof cell !== 'string') return value;
  return isSpreadsheetFormula(cell) ? `'${cell}` : cell;
}

/**
 * Escape every cell of an array-of-arrays sheet (`aoa_to_sheet`). Array and
 * object cells are written as escaped text, never as SheetJS cell objects.
 */
export function escapeSpreadsheetMatrix<T>(
  rows: readonly (readonly T[])[]
): (T | string)[][] {
  return rows.map((row) => row.map(escapeSpreadsheetFormula));
}

/**
 * Escape the keys and values of object rows (`json_to_sheet`). Keys become
 * header cells, so a user-defined column name is escaped as well. Array and
 * object values are written as escaped text, never as SheetJS cell objects.
 */
export function escapeSpreadsheetRows<T extends object>(
  rows: readonly T[]
): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        escapeSpreadsheetFormula(key),
        escapeSpreadsheetFormula(value),
      ])
    )
  );
}

export interface SafeCsvOptions {
  /** Field separator. Defaults to a comma. */
  delimiter?: string;
  /** Record separator. Defaults to CRLF. */
  newline?: string;
  /** Quote every field instead of only the ones that need it. */
  quoteAll?: boolean;
}

const BYTE_ORDER_MARK = '\ufeff';

function fieldText(value: SpreadsheetScalar): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  return String(value);
}

/**
 * Serialize one CSV field. A formula-leading string is prefixed with an
 * apostrophe and quoted; a field holding the delimiter, a quote, a line break,
 * a BOM, or leading/trailing spaces is quoted with doubled inner quotes.
 */
export function safeCsvField(value: unknown, options: SafeCsvOptions = {}) {
  const delimiter = options.delimiter ?? ',';
  const cell = normalizeSpreadsheetCell(value);
  const escaped = escapeSpreadsheetFormula(cell);
  const formula = escaped !== cell;
  const text = fieldText(escaped);
  const needsQuotes =
    options.quoteAll === true ||
    formula ||
    text.includes(delimiter) ||
    /["\r\n]/.test(text) ||
    text.includes(BYTE_ORDER_MARK) ||
    text.startsWith(' ') ||
    text.endsWith(' ');
  return needsQuotes ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Serialize rows of cells, header row included, without a trailing newline. */
export function matrixToSafeCsv(
  rows: readonly (readonly unknown[])[],
  options: SafeCsvOptions = {}
): string {
  const delimiter = options.delimiter ?? ',';
  return rows
    .map((row) =>
      row.map((cell) => safeCsvField(cell, options)).join(delimiter)
    )
    .join(options.newline ?? '\r\n');
}

/**
 * Serialize object rows with a header taken from the first row's keys (or
 * `columns`), matching papaparse's `unparse` output for the same rows. An
 * empty input yields an empty string.
 */
export function objectRowsToSafeCsv<T extends object>(
  rows: readonly T[],
  options: SafeCsvOptions & { columns?: readonly string[] } = {}
): string {
  const first = rows[0];
  if (first === undefined) return '';
  const columns = options.columns ?? Object.keys(first);
  return matrixToSafeCsv(
    [
      columns,
      ...rows.map((row) =>
        columns.map((column) => (row as Record<string, unknown>)[column])
      ),
    ],
    options
  );
}
