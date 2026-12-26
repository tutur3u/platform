import {
  TRANSACTION_EXPORT_COLUMNS,
  type FinanceExportCellValue,
  type FinanceExportErrorCode,
  type FinanceExportFile,
  type FinanceExportFilterKind,
  type FinanceExportRow,
} from './reportTypes';

/** Matches Flutter's 10 MB mobile export size ceiling. */
export const TRANSACTION_EXPORT_MAX_BYTES = 10 * 1024 * 1024;
export const TRANSACTION_EXPORT_FILENAME = 'transactions.csv';

const FORMULA_START_CHARS = new Set(['=', '+', '-', '@']);
const PURE_DECIMAL_PATTERN = /^[+-]?\d+(?:\.\d+)?$/;

export class FinanceExportError extends Error {
  readonly code: FinanceExportErrorCode;

  constructor(code: FinanceExportErrorCode, message: string) {
    super(message);
    this.name = 'FinanceExportError';
    this.code = code;
  }
}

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
 * Formats one CSV cell matching Flutter `_csvCell`:
 * - Numeric cells (e.g. `amount: -34.5` or `"-34.5"`) stay numbers and are NOT prefixed with `'`.
 * - Text cells whose trimmed start begins with `=`, `+`, `-`, or `@` are prefixed with `'`
 *   to neutralize spreadsheet formula injection.
 * - Double quotes are doubled (`""`) and every cell is quoted.
 */
export function formatExportCsvCell(
  value: FinanceExportCellValue,
  options: { readonly isNumeric?: boolean } = {}
): string {
  if (value === null || value === undefined) {
    return '""';
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '""';
    const text = Object.is(value, -0) ? '0' : String(value);
    return `"${text}"`;
  }

  if (typeof value === 'boolean') {
    return `"${value ? 'true' : 'false'}"`;
  }

  const trimmed = value.trim();
  if (options.isNumeric && PURE_DECIMAL_PATTERN.test(trimmed)) {
    return `"${trimmed}"`;
  }

  const trimmedStart = value.trimStart();
  const firstChar = trimmedStart.charAt(0);
  const needsFormulaGuard =
    firstChar.length > 0 && FORMULA_START_CHARS.has(firstChar);
  const escaped = value.replace(/"/g, '""');
  return `"${needsFormulaGuard ? "'" : ''}${escaped}"`;
}

/** Validates export preconditions matching Flutter `TransactionListPage` and `FinanceRepositoryExport`. */
export function getExportRefusalReason(options: {
  readonly filterKind?: FinanceExportFilterKind;
  readonly hasWorkspaceCurrency?: boolean;
}): FinanceExportErrorCode | null {
  if (options.filterKind === 'transfer') {
    return 'transfer-unsupported';
  }
  if (options.hasWorkspaceCurrency === false) {
    return 'currency-required';
  }
  return null;
}

/**
 * Builds the 14-column transactions CSV string WITHOUT a UTF-8 BOM
 * (the BOM is added when sharing/saving via `prepareExportCsvFile`).
 * Returns `null` when there are no rows to export.
 */
export function buildTransactionsCsv(
  rows: readonly FinanceExportRow[]
): string | null {
  if (rows.length === 0) return null;

  const lines: string[] = [TRANSACTION_EXPORT_COLUMNS.join(',')];
  let byteLength = utf8ByteLength(lines[0]!) + 1;

  for (const row of rows) {
    const line = TRANSACTION_EXPORT_COLUMNS.map((col) =>
      formatExportCsvCell(row[col], { isNumeric: col === 'amount' })
    ).join(',');
    byteLength += utf8ByteLength(line) + 1;
    if (byteLength > TRANSACTION_EXPORT_MAX_BYTES) {
      throw new FinanceExportError(
        'size-limit',
        'Transaction export exceeds the 10 MB mobile size limit.'
      );
    }
    lines.push(line);
  }

  return `${lines.join('\n')}\n`;
}

/** Wraps a generated CSV string with UTF-8 BOM for spreadsheet-safe sharing/saving. */
export function prepareExportCsvFile(
  csv: string,
  rowCount: number
): FinanceExportFile {
  return {
    fileName: TRANSACTION_EXPORT_FILENAME,
    mimeType: 'text/csv',
    content: csv,
    contentWithBom: `\uFEFF${csv}`,
    rowCount,
  };
}
