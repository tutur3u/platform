// Formula-injection guard (OWASP CSV injection) for every CSV and XLSX export
// of user-entered text. Excel, LibreOffice and Google Sheets evaluate a cell
// whose first meaningful character is = + - @ (or the full-width ＝ ＋ － ＠),
// TAB, CR or LF as a formula. Leading whitespace, NBSP, BOM and other
// invisible control or format characters do not stop that, so they are
// skipped before the trigger is checked. Only strings are escaped: numbers,
// booleans and dates keep their type, so negative amounts stay numeric.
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

/**
 * Prefix a formula-leading string with an apostrophe so spreadsheets read it
 * as text. Any non-string value is returned unchanged.
 */
export function escapeSpreadsheetFormula<T>(value: T): T | string {
  return typeof value === 'string' && isSpreadsheetFormula(value)
    ? `'${value}`
    : value;
}

/** Escape every string cell of an array-of-arrays sheet (`aoa_to_sheet`). */
export function escapeSpreadsheetMatrix<T>(
  rows: readonly (readonly T[])[]
): (T | string)[][] {
  return rows.map((row) => row.map(escapeSpreadsheetFormula));
}

/**
 * Escape the keys and string values of object rows (`json_to_sheet`). Keys
 * become header cells, so a user-defined column name is escaped as well.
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

function fieldText(value: unknown): string {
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
  const escaped = escapeSpreadsheetFormula(value);
  const formula = escaped !== value;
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
