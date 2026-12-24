import { safeProduct } from './bounds.ts';
import {
  type FileLimits,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';

/**
 * A cell value. `formula` is the only formula form. A string may start with
 * `=` and remains text.
 */
export type SheetFileValue =
  | { readonly kind: 'string'; readonly text: string }
  | {
      readonly kind: 'number';
      readonly value: number;
      /** Places shown after the point, for a number written with zeros at the end, such as 12.50. */
      readonly decimals?: number;
    }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'formula'; readonly formula: string };

export interface SheetFileCell {
  readonly column: number;
  readonly row: number;
  readonly value: SheetFileValue;
}

export interface SheetFileSheet {
  readonly name: string;
  readonly cells: readonly SheetFileCell[];
}

export interface SheetFileWorkbook {
  readonly sheets: readonly SheetFileSheet[];
}

const MAX_SHOWN_DECIMALS = 14;

/** The number written with `decimals` places, or null when that would change its value. */
export function fixedNumberText(
  value: number,
  decimals: number
): string | null {
  if (
    !Number.isInteger(decimals) ||
    decimals < 1 ||
    decimals > MAX_SHOWN_DECIMALS ||
    Math.abs(value) >= 1e21
  ) {
    return null;
  }
  const text = value.toFixed(decimals);
  return Number(text) === value ? text : null;
}

const SHEET_NAME = /^[^:\\/?*[\]]{1,31}$/;

export function normalizeSheetWorkbook(
  workbook: SheetFileWorkbook,
  override?: Partial<FileLimits>
): SheetFileWorkbook {
  const limits = resolveFileLimits(override);
  if (!workbook || !Array.isArray(workbook.sheets)) {
    throw new SheetFileError('value', 'workbook sheets are missing');
  }
  if (workbook.sheets.length > limits.maxSheets) {
    throw new SheetFileError('dimensions', 'sheet limit');
  }
  const names = new Set<string>();
  const occupied = { cells: 0 };
  return {
    sheets: workbook.sheets.map((sheet) => {
      if (!sheet || typeof sheet.name !== 'string') {
        throw new SheetFileError('value', 'sheet name is missing');
      }
      assertSheetName(sheet.name);
      const key = asciiCaseFold(sheet.name);
      if (names.has(key)) {
        throw new SheetFileError('dimensions', 'duplicate sheet name');
      }
      names.add(key);
      return normalizeSheet(sheet, limits, occupied);
    }),
  };
}

export function assertSheetName(name: string): void {
  const trimmed = name !== name.trim();
  const quoted = name.startsWith("'") || name.endsWith("'");
  if (trimmed || quoted || !SHEET_NAME.test(name)) {
    throw new SheetFileError('value', 'sheet name is not portable');
  }
}

function normalizeSheet(
  sheet: SheetFileSheet,
  limits: FileLimits,
  occupied: { cells: number }
): SheetFileSheet {
  if (!Array.isArray(sheet.cells)) {
    throw new SheetFileError('value', 'sheet cells are missing');
  }
  const cells = [...sheet.cells].sort(compareCells);
  let maxColumn = -1;
  let maxRow = -1;
  let previous: SheetFileCell | undefined;
  const clean: SheetFileCell[] = [];
  for (const cell of cells) {
    if (
      !cell ||
      typeof cell.column !== 'number' ||
      typeof cell.row !== 'number'
    ) {
      throw new SheetFileError('value', 'cell address is missing');
    }
    assertIndex(cell.column, limits.maxColumns, 'column');
    assertIndex(cell.row, limits.maxRows, 'row');
    if (
      previous &&
      previous.column === cell.column &&
      previous.row === cell.row
    ) {
      throw new SheetFileError('dimensions', 'duplicate cell');
    }
    const value = normalizeValue(cell.value, limits);
    const next = { column: cell.column, row: cell.row, value };
    clean.push(next);
    previous = next;
    if (cell.column > maxColumn) maxColumn = cell.column;
    if (cell.row > maxRow) maxRow = cell.row;
    occupied.cells += 1;
    if (occupied.cells > limits.maxCells) {
      throw new SheetFileError('dimensions', 'cell limit');
    }
  }
  if (clean.length > 0) {
    const area = safeProduct(maxColumn + 1, maxRow + 1);
    if (area === null || area > limits.maxGridCells) {
      throw new SheetFileError(
        'dimensions',
        'sheet rectangle exceeds the cell limit'
      );
    }
  }
  return { name: sheet.name, cells: clean };
}

function normalizeValue(
  value: SheetFileValue,
  limits: FileLimits
): SheetFileValue {
  if (!value || typeof value !== 'object') {
    throw new SheetFileError('value', 'cell value is missing');
  }
  switch (value.kind) {
    case 'string': {
      const text = assertText(value.text, limits.maxCellChars, 'string');
      if (text.length === 0) {
        throw new SheetFileError('value', 'empty string is not a cell');
      }
      return { kind: 'string', text };
    }
    case 'number':
      if (typeof value.value !== 'number' || !Number.isFinite(value.value)) {
        throw new SheetFileError('value', 'number must be finite');
      }
      if (value.decimals === undefined) {
        return { kind: 'number', value: value.value };
      }
      if (fixedNumberText(value.value, value.decimals) === null) {
        throw new SheetFileError('value', 'decimals do not fit the number');
      }
      return {
        kind: 'number',
        value: value.value,
        decimals: value.decimals,
      };
    case 'boolean':
      if (typeof value.value !== 'boolean') {
        throw new SheetFileError('value', 'boolean is invalid');
      }
      return { kind: 'boolean', value: value.value };
    case 'formula': {
      const formula = assertText(value.formula, limits.maxCellChars, 'formula');
      if (!formula.startsWith('=') || formula.length < 2) {
        throw new SheetFileError('value', 'formula must start with =');
      }
      return { kind: 'formula', formula };
    }
    default:
      throw new SheetFileError('value', 'unknown cell kind');
  }
}

function assertText(text: unknown, maxChars: number, label: string): string {
  if (typeof text !== 'string') {
    throw new SheetFileError('value', `${label} must be a string`);
  }
  if (text.length > maxChars) {
    throw new SheetFileError('value', `${label} exceeds the character limit`);
  }
  if (text.includes('\0')) {
    throw new SheetFileError('value', `${label} contains a NUL`);
  }
  return text;
}

function assertIndex(value: number, limit: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value >= limit) {
    throw new SheetFileError('dimensions', `${label} is outside the sheet`);
  }
}

function compareCells(left: SheetFileCell, right: SheetFileCell): number {
  return left.row - right.row || left.column - right.column;
}

function asciiCaseFold(name: string): string {
  return name.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());
}
