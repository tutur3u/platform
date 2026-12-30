import type { SheetCellCoord, SheetParsedAddress } from './editTypes';

export const ORIGIN_CELL: SheetCellCoord = { column: 0, row: 0 };

const COLUMN_PATTERN = /^[A-Za-z]{1,11}$/;
const ROW_PATTERN = /^[1-9][0-9]{0,15}$/;
const ADDRESS_PATTERN = /^(\$?)([A-Za-z]{1,11})(\$?)([1-9][0-9]{0,15})$/;

/** `0 -> A`, `25 -> Z`, `26 -> AA`. */
export function sheetColumnLabel(column: number): string {
  if (!Number.isInteger(column) || column < 0) {
    throw new RangeError('column must be a non-negative integer');
  }
  let number = column + 1;
  let label = '';
  while (number > 0) {
    label = String.fromCharCode(65 + ((number - 1) % 26)) + label;
    number = Math.floor((number - 1) / 26);
  }
  return label;
}

/** `A -> 0`, case-insensitive. Null for anything other than 1-11 letters. */
export function parseSheetColumn(label: string): number | null {
  if (!COLUMN_PATTERN.test(label)) return null;
  let number = 0;
  const upper = label.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    number = number * 26 + (upper.charCodeAt(i) - 64);
    if (!Number.isSafeInteger(number)) return null;
  }
  return number - 1;
}

function parseSheetRow(label: string): number | null {
  if (!ROW_PATTERN.test(label)) return null;
  const number = Number(label);
  if (!Number.isSafeInteger(number) || String(number) !== label) return null;
  return number - 1;
}

/** Formats zero-based cell coordinate to canonical A1 key (`B3`). */
export function formatCellA1(cell: SheetCellCoord): string {
  return `${sheetColumnLabel(cell.column)}${cell.row + 1}`;
}

/** Parses `B3`, `b3`, or `$B$3`. Null when input is not one cell reference. */
export function parseSheetAddress(input: string): SheetParsedAddress | null {
  const match = ADDRESS_PATTERN.exec(input);
  if (!match?.[2] || !match[4]) return null;
  const column = parseSheetColumn(match[2]);
  const row = parseSheetRow(match[4]);
  if (column === null || row === null) return null;
  return {
    cell: { column, row },
    columnAbsolute: match[1] === '$',
    rowAbsolute: match[3] === '$',
  };
}

/** Parses a stored cell key, which must already be canonical (`B3`). */
export function parseCanonicalSheetKey(key: string): SheetCellCoord | null {
  const address = parseSheetAddress(key);
  if (!address) return null;
  return formatCellA1(address.cell) === key ? address.cell : null;
}

export function clampSheetCell(
  cell: SheetCellCoord,
  columnCount: number,
  rowCount: number
): SheetCellCoord {
  return {
    column: Math.max(0, Math.min(columnCount - 1, cell.column)),
    row: Math.max(0, Math.min(rowCount - 1, cell.row)),
  };
}

export function cellsEqual(a: SheetCellCoord, b: SheetCellCoord): boolean {
  return a.column === b.column && a.row === b.row;
}
