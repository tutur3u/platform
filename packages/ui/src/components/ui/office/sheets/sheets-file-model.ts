import {
  fixedNumberText,
  type SheetFileCell,
  type SheetFileSheet,
  type SheetFileValue,
  type SheetFileWorkbook,
} from '@tuturuuu/office-sheets-core/file-csv';
import { formatAddress, parseAddress } from '@tuturuuu/office-sheets-core/grid';
import { cellNumber } from './cell-number';
import {
  createWorksheet,
  DEFAULT_WORKSHEET_BOUNDS,
  isCellInWorksheet,
  isFormulaSource,
  type SheetsWorksheet,
  type SheetsWorksheetBounds,
} from './workbook-model';

/**
 * Conversion between the editor's string-source workbook and the typed file
 * model in `@tuturuuu/office-sheets-core`. A literal-marked cell is always a
 * `string` value and a file `string` value is never a formula, so text that
 * starts with `=` keeps its characters and is never evaluated in either
 * direction.
 */

const CANONICAL_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{0,14}[1-9])?$/;

/** A source typed as a number only when the number prints back unchanged. */
function sourceNumber(source: string): number | null {
  if (!CANONICAL_NUMBER.test(source) || source === '-0') return null;
  const value = Number(source);
  return Number.isFinite(value) && String(value) === source ? value : null;
}

/** A number typed with zeros at the end, such as 12.50, with the places it shows. */
function paddedNumber(source: string): SheetFileValue | null {
  const value = cellNumber(source);
  const decimals = source.split('.')[1]?.length ?? 0;
  return value !== null && fixedNumberText(value, decimals) === source
    ? { kind: 'number', value, decimals }
    : null;
}

export function sourceToFileValue(
  source: string,
  literal: boolean
): SheetFileValue {
  if (!literal && isFormulaSource(source)) {
    return { kind: 'formula', formula: source };
  }
  const number = literal ? null : sourceNumber(source);
  if (number !== null) return { kind: 'number', value: number };
  return (
    (literal ? null : paddedNumber(source)) ?? { kind: 'string', text: source }
  );
}

export function fileValueToSource(value: SheetFileValue): {
  readonly source: string;
  readonly literal: boolean;
} {
  switch (value.kind) {
    case 'formula':
      return { source: value.formula, literal: false };
    case 'string':
      return { source: value.text, literal: isFormulaSource(value.text) };
    case 'number': {
      const shown = fixedNumberText(value.value, value.decimals ?? 0);
      // Formulas must count the cell as the number in the file.
      const counted = shown !== null && cellNumber(shown) === value.value;
      return {
        source: counted ? shown : String(value.value),
        literal: false,
      };
    }
    case 'boolean':
      return { source: value.value ? 'TRUE' : 'FALSE', literal: false };
    default:
      throw new TypeError('unknown cell kind');
  }
}

/**
 * Characters a portable sheet name cannot hold. The file model also rejects
 * leading or trailing spaces and apostrophes.
 */
const NAME_FORBIDDEN = /[:\\/?*[\]\0]/g;
const MAX_SHEET_NAME = 31;

function baseSheetName(name: string, fallback: string): string {
  const cleaned = name
    .replaceAll(NAME_FORBIDDEN, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();
  const base = cleaned.length > 0 ? cleaned : fallback;
  return Array.from(base).slice(0, MAX_SHEET_NAME).join('').trimEnd();
}

/**
 * Portable, case-insensitively unique sheet names in workbook order. Names
 * that are already portable and unique are kept as they are.
 */
export function portableSheetNames(
  names: readonly string[],
  fallback: (position: number) => string
): string[] {
  const used = new Set<string>();
  return names.map((name, index) => {
    const backup = baseSheetName(fallback(index + 1), 'Sheet');
    const base = baseSheetName(name, backup);
    let candidate = base;
    for (let suffix = 2; used.has(candidate.toLowerCase()); suffix += 1) {
      const tail = ` (${suffix})`;
      const head = Array.from(base)
        .slice(0, MAX_SHEET_NAME - tail.length)
        .join('')
        .trimEnd();
      candidate = `${head}${tail}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export function worksheetToFileSheet(
  sheet: SheetsWorksheet,
  name: string
): SheetFileSheet {
  const cells: SheetFileCell[] = [];
  for (const [key, source] of Object.entries(sheet.cells)) {
    const address = parseAddress(key);
    if (!address || source === '' || !isCellInWorksheet(sheet, address)) {
      continue;
    }
    const literal = sheet.literals?.[key] === true;
    cells.push({
      column: address.column,
      row: address.row,
      value: sourceToFileValue(source, literal),
    });
  }
  return { name, cells };
}

/** Typed file workbook for the given sheets, with portable names. */
export function worksheetsToFileWorkbook(
  sheets: readonly SheetsWorksheet[],
  fallbackName: (position: number) => string
): SheetFileWorkbook {
  const names = portableSheetNames(
    sheets.map((sheet) => sheet.name),
    fallbackName
  );
  return {
    sheets: sheets.map((sheet, index) =>
      worksheetToFileSheet(sheet, names[index] ?? sheet.name)
    ),
  };
}

/**
 * Builds a worksheet from one file sheet. Bounds grow to fit every cell and
 * never shrink below `bounds`.
 */
export function fileSheetToWorksheet(
  file: SheetFileSheet,
  id: string,
  name: string,
  bounds: SheetsWorksheetBounds = DEFAULT_WORKSHEET_BOUNDS
): SheetsWorksheet {
  let columnCount = bounds.columnCount;
  let rowCount = bounds.rowCount;
  const cells: Record<string, string> = {};
  const literals: Record<string, true> = {};
  let hasLiteral = false;
  for (const cell of file.cells) {
    const { source, literal } = fileValueToSource(cell.value);
    if (source === '') continue;
    const key = formatAddress(cell);
    cells[key] = source;
    if (literal) {
      literals[key] = true;
      hasLiteral = true;
    }
    if (cell.column >= columnCount) columnCount = cell.column + 1;
    if (cell.row >= rowCount) rowCount = cell.row + 1;
  }
  const sheet = createWorksheet(id, name, { columnCount, rowCount });
  return hasLiteral ? { ...sheet, cells, literals } : { ...sheet, cells };
}

/** File name without its extension, or `fallback` when nothing is left. */
export function fileStem(fileName: string, fallback: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  return stem.length > 0 ? stem : fallback;
}

/** A download name with characters common file systems reject replaced. */
export function downloadName(stem: string, extension: 'csv' | 'xlsx'): string {
  const cleaned = stem
    .replaceAll(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const safe = Array.from(cleaned).slice(0, 120).join('').trim();
  return `${safe.length > 0 ? safe : 'sheet'}.${extension}`;
}
