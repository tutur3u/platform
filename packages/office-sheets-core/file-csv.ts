import { safeProduct } from './bounds.ts';
import {
  type FileLimits,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';
import {
  fixedNumberText,
  normalizeSheetWorkbook,
  type SheetFileCell,
  type SheetFileValue,
  type SheetFileWorkbook,
} from './file-values.ts';

export {
  HARD_FILE_LIMITS,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';
export {
  fixedNumberText,
  normalizeSheetWorkbook,
  type SheetFileCell,
  type SheetFileSheet,
  type SheetFileValue,
  type SheetFileWorkbook,
} from './file-values.ts';

/**
 * PapaParse 5.7.0 is the MIT CSV parser already used by apps/web and
 * apps/workspace. Copyright (c) 2015 Matthew Holt. MIT requires that notice
 * and the permission notice to ship with substantial copies of PapaParse.
 * This module does not copy PapaParse; callers inject it.
 */
export const PAPA_PARSE = Object.freeze({
  package: 'papaparse',
  version: '5.7.0',
  license: 'MIT',
  copyright: 'Copyright (c) 2015 Matthew Holt',
  repository: 'https://github.com/mholt/PapaParse',
});

const PAPA_CONFIG = {
  header: false,
  skipEmptyLines: false,
  dynamicTyping: false,
  delimiter: ',',
} as const;

export interface PapaParseLike {
  parse(
    input: string,
    config: typeof PAPA_CONFIG
  ): {
    readonly data: unknown;
    readonly errors: readonly { readonly message?: string }[];
  };
}

/** Raw CSV fields. The parser must not coerce numbers or formulas. */
export interface CsvFieldParser {
  parse(text: string): readonly (readonly string[])[];
}

const CSV_SHEET = 'Sheet1';
// Mirrors SPREADSHEET_FORMULA_TRIGGER in packages/utils/src/csv-safe.ts. This
// package has no workspace runtime dependencies, so the pattern is copied, and
// scripts/check-csv-export-safety.js fails when the two copies differ.
const SPREADSHEET_FORMULA_TRIGGER =
  /^[\s\u00a0\ufeff\p{Cc}\p{Cf}]*[=+\-@\t\r\n\uff1d\uff0b\uff0d\uff20]/u;

/**
 * Import CSV as string cells. Text that looks like a formula stays a string.
 * `parser` is the injected field parser; use `csvParserFromPapa` for PapaParse.
 */
export function importCsv(
  input: string | Uint8Array,
  parser: CsvFieldParser,
  override?: Partial<FileLimits>
): SheetFileWorkbook {
  const limits = resolveFileLimits(override);
  const text = decodeCsv(input, limits.maxInputBytes);
  const rows = parseFields(parser, text);
  return workbookFromRows(rows, limits);
}

/** One sheet. Formula-looking text is prefixed so a spreadsheet will not run it. */
export function exportCsv(
  workbook: SheetFileWorkbook,
  override?: Partial<FileLimits>
): string {
  const limits = resolveFileLimits(override);
  const normalized = normalizeSheetWorkbook(workbook, limits);
  if (normalized.sheets.length > 1) {
    throw new SheetFileError('dimensions', 'CSV holds one sheet');
  }
  const sheet = normalized.sheets[0];
  if (!sheet || sheet.cells.length === 0) return '';
  return renderSheet(sheet.cells, limits.maxOutputBytes);
}

export function csvParserFromPapa(papa: PapaParseLike): CsvFieldParser {
  return {
    parse(text: string): string[][] {
      const result = papa.parse(text, PAPA_CONFIG);
      const error = result.errors[0]?.message;
      if (result.errors.length > 0) {
        throw new SheetFileError('csv-parse', error || 'CSV parser failed');
      }
      return stringRows(result.data);
    },
  };
}

/** Prefix text a spreadsheet would treat as a formula. Other text is unchanged. */
export function guardCsvText(text: string): string {
  return SPREADSHEET_FORMULA_TRIGGER.test(text) ? `'${text}` : text;
}

function decodeCsv(input: string | Uint8Array, maxInputBytes: number): string {
  if (typeof input === 'string' && input.length > maxInputBytes) {
    throw new SheetFileError('input-bytes', 'CSV input exceeds the byte limit');
  }
  if (typeof input === 'string') assertScalars(input);
  else if (!(input instanceof Uint8Array)) {
    throw new SheetFileError(
      'csv-parse',
      'CSV input must be UTF-8 text or bytes'
    );
  }
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (bytes.byteLength > maxInputBytes) {
    throw new SheetFileError('input-bytes', 'CSV input exceeds the byte limit');
  }
  const utf16 =
    bytes.byteLength >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xff));
  if (utf16) throw new SheetFileError('csv-parse', 'CSV must be UTF-8');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SheetFileError('csv-parse', 'CSV must be UTF-8');
  }
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function assertScalars(text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new SheetFileError('csv-parse', 'CSV text has a lone surrogate');
      }
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new SheetFileError('csv-parse', 'CSV text has a lone surrogate');
    }
  }
}

function parseFields(
  parser: CsvFieldParser,
  text: string
): readonly (readonly string[])[] {
  try {
    return stringRows(parser.parse(text));
  } catch (error) {
    if (error instanceof SheetFileError) throw error;
    const message =
      error instanceof Error ? error.message : 'CSV parser failed';
    throw new SheetFileError('csv-parse', message);
  }
}

function stringRows(data: unknown): string[][] {
  if (!Array.isArray(data)) {
    throw new SheetFileError('csv-parse', 'CSV parser returned a non-array');
  }
  return data.map((row, rowIndex) => {
    if (!Array.isArray(row)) {
      throw new SheetFileError(
        'csv-parse',
        `CSV row ${rowIndex + 1} is not an array`
      );
    }
    return row.map((field, column) => {
      if (field === null || field === undefined) return '';
      if (typeof field !== 'string') {
        throw new SheetFileError(
          'csv-parse',
          `CSV field ${column + 1} on row ${rowIndex + 1} is not a string`
        );
      }
      return field;
    });
  });
}

function workbookFromRows(
  rows: readonly (readonly string[])[],
  limits: FileLimits
): SheetFileWorkbook {
  if (rows.length > limits.maxRows) {
    throw new SheetFileError('dimensions', 'row limit');
  }
  let width = 0;
  let occupied = 0;
  const cells: SheetFileCell[] = [];
  for (let row = 0; row < rows.length; row += 1) {
    const fields = rows[row] ?? [];
    if (fields.length > limits.maxColumns) {
      throw new SheetFileError('dimensions', 'column limit');
    }
    if (fields.length > width) width = fields.length;
    if (width > 0) {
      const area = safeProduct(row + 1, width);
      if (area === null || area > limits.maxGridCells) {
        throw new SheetFileError(
          'dimensions',
          'sheet rectangle exceeds the cell limit'
        );
      }
    }
    for (let column = 0; column < fields.length; column += 1) {
      const text = fields[column] ?? '';
      if (text.length === 0) continue;
      if (text.length > limits.maxCellChars) {
        throw new SheetFileError('value', 'string exceeds the character limit');
      }
      if (text.includes('\0')) {
        throw new SheetFileError('value', 'string contains a NUL');
      }
      occupied += 1;
      if (occupied > limits.maxCells) {
        throw new SheetFileError('dimensions', 'cell limit');
      }
      cells.push({ column, row, value: { kind: 'string', text } });
    }
  }
  return normalizeSheetWorkbook(
    {
      sheets: [{ name: CSV_SHEET, cells }],
    },
    limits
  );
}

function renderSheet(
  cells: readonly SheetFileCell[],
  maxOutputBytes: number
): string {
  let maxColumn = 0;
  let maxRow = 0;
  for (const cell of cells) {
    if (cell.column > maxColumn) maxColumn = cell.column;
    if (cell.row > maxRow) maxRow = cell.row;
  }
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let index = 0;
  let bytes = maxRow * 2 + (maxRow + 1) * maxColumn;
  for (let row = 0; row <= maxRow; row += 1) {
    const fields: string[] = [];
    for (let column = 0; column <= maxColumn; column += 1) {
      const cell = cells[index];
      let field = '""';
      if (cell && cell.row === row && cell.column === column) {
        field = quoteCsvField(csvText(cell.value));
        index += 1;
      }
      bytes += encoder.encode(field).byteLength;
      if (bytes > maxOutputBytes) {
        throw new SheetFileError(
          'output-bytes',
          'CSV output exceeds the byte limit'
        );
      }
      fields.push(field);
    }
    lines.push(fields.join(','));
  }
  return lines.join('\r\n');
}

function csvText(value: SheetFileValue): string {
  switch (value.kind) {
    case 'string':
      return guardCsvText(value.text);
    case 'formula':
      return guardCsvText(value.formula);
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'number':
      return formatCsvNumber(value.value, value.decimals);
    default:
      throw new SheetFileError('value', 'unknown cell kind');
  }
}

function formatCsvNumber(value: number, decimals = 0): string {
  const text =
    fixedNumberText(value, decimals) ??
    (Object.is(value, -0) ? '0' : String(value));
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) {
    throw new SheetFileError('value', 'number has no safe CSV form');
  }
  return text;
}

function quoteCsvField(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}
