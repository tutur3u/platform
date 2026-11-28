import type { VisibleSpan } from './axis.js';
import {
  assertColumn,
  assertRow,
  assertSafe,
  fail,
  MAX_COLUMN_INDEX,
  MAX_ROW_INDEX,
  safeProduct,
} from './bounds.js';

export { AxisModel, type AxisOverride, type VisibleSpan } from './axis.js';
export { MAX_COLUMN_INDEX, MAX_ROW_INDEX } from './bounds.js';

export interface CellAddress {
  readonly column: number;
  readonly row: number;
}
export interface Span {
  readonly start: number;
  readonly end: number;
}
export interface ParsedAddress extends CellAddress {
  readonly columnAbsolute: boolean;
  readonly rowAbsolute: boolean;
}
export type GridRange = Readonly<{ columns: Span | null; rows: Span | null }>;
export interface CellSelection {
  readonly anchor: CellAddress;
  readonly focus: CellAddress;
}
export interface OccupiedCell<T> {
  readonly column: number;
  readonly row: number;
  readonly value: T;
}
type Maybe = Span | null;
type Flags = Partial<ParsedAddress>;
type Read = (label: string) => number | null;
type VS = VisibleSpan;
function assertCell(cell: CellAddress): CellAddress {
  assertColumn(cell.column);
  assertRow(cell.row);
  return { column: cell.column, row: cell.row };
}
function copySpan(span: Span, assertIndex: (value: number) => void): Span {
  assertIndex(span.start);
  assertIndex(span.end);
  if (span.start > span.end) fail('span is reversed');
  return { start: span.start, end: span.end };
}
function ordered(left: number, right: number): Span {
  return { start: Math.min(left, right), end: Math.max(left, right) };
}
function clampIndex(value: number, delta: number, max: number): number {
  if (delta > 0) return value > max - delta ? max : value + delta;
  return delta < 0 && value < -delta ? 0 : value + delta;
}
function indexesOf(span: Maybe, keys: Iterable<number>): number[] {
  const ascending = (left: number, right: number) => left - right;
  if (!span) return [...keys].sort(ascending);
  const present = new Set(keys);
  const length = span.end - span.start + 1;
  if (Number.isSafeInteger(length) && length <= present.size) {
    const found: number[] = [];
    for (let index = span.start; index <= span.end; index += 1) {
      if (present.has(index)) found.push(index);
    }
    return found;
  }
  return [...present]
    .filter((index) => index >= span.start && index <= span.end)
    .sort(ascending);
}
export function rectRange(start: CellAddress, end: CellAddress): GridRange {
  const left = assertCell(start);
  const right = assertCell(end);
  return {
    columns: ordered(left.column, right.column),
    rows: ordered(left.row, right.row),
  };
}
export function columnRange(start: number, end: number): GridRange {
  assertColumn(start);
  assertColumn(end);
  return { columns: ordered(start, end), rows: null };
}
export function rowRange(start: number, end: number): GridRange {
  assertRow(start);
  assertRow(end);
  return { columns: null, rows: ordered(start, end) };
}
function normalizeRange(range: GridRange): GridRange {
  if (range.columns === undefined || range.rows === undefined) fail('invalid');
  return {
    columns: range.columns ? copySpan(range.columns, assertColumn) : null,
    rows: range.rows ? copySpan(range.rows, assertRow) : null,
  };
}
export function formatColumn(column: number): string {
  assertColumn(column);
  let number = column + 1;
  let label = '';
  while (number > 0) {
    label = String.fromCharCode(65 + ((number - 1) % 26)) + label;
    number = Math.floor((number - 1) / 26);
  }
  return label;
}
export function parseColumn(label: string): number | null {
  if (!/^[A-Za-z]{1,11}$/.test(label)) return null;
  let number = 0;
  const upper = label.toUpperCase();
  for (let index = 0; index < upper.length; index += 1) {
    number = number * 26 + (upper.charCodeAt(index) - 64);
    if (!Number.isSafeInteger(number)) return null;
  }
  const column = number - 1;
  return column <= MAX_COLUMN_INDEX ? column : null;
}
function parseRow(label: string): number | null {
  if (!/^[1-9][0-9]{0,15}$/.test(label)) return null;
  if (String(Number(label)) !== label) return null;
  const number = Number(label);
  if (!Number.isSafeInteger(number)) return null;
  const row = number - 1;
  return row <= MAX_ROW_INDEX ? row : null;
}
export function parseAddress(input: string): ParsedAddress | null {
  const match = /^(\$?)([A-Za-z]{1,11})(\$?)([1-9][0-9]{0,15})$/.exec(input);
  if (!match?.[2] || !match[4]) return null;
  const column = parseColumn(match[2]);
  const row = parseRow(match[4]);
  if (column === null || row === null) return null;
  return {
    column,
    row,
    columnAbsolute: match[1] === '$',
    rowAbsolute: match[3] === '$',
  };
}
export function formatAddress(cell: CellAddress, flags: Flags = {}): string {
  const address = assertCell(cell);
  const columnMark = flags.columnAbsolute ? '$' : '';
  const rowMark = flags.rowAbsolute ? '$' : '';
  const column = formatColumn(address.column);
  return `${columnMark}${column}${rowMark}${address.row + 1}`;
}
function parseRef(input: string, pattern: RegExp, parse: Read): number | null {
  const label = pattern.exec(input)?.[2];
  return label ? parse(label) : null;
}
export function parseRange(input: string): GridRange | null {
  const parts = input.split(':');
  const left = parts[0];
  const right = parts[1];
  if (parts.length === 1) {
    const address = left ? parseAddress(left) : null;
    return address ? rectRange(address, address) : null;
  }
  if (parts.length !== 2 || !left || !right) return null;
  const startAddress = parseAddress(left);
  const endAddress = parseAddress(right);
  if (startAddress && endAddress) return rectRange(startAddress, endAddress);
  if (startAddress || endAddress) return null;
  const columnPattern = /^(\$?)([A-Za-z]{1,11})$/;
  const startColumn = parseRef(left, columnPattern, parseColumn);
  const endColumn = parseRef(right, columnPattern, parseColumn);
  if (startColumn !== null && endColumn !== null)
    return columnRange(startColumn, endColumn);
  const rowPattern = /^(\$?)([1-9][0-9]{0,15})$/;
  const startRow = parseRef(left, rowPattern, parseRow);
  const endRow = parseRef(right, rowPattern, parseRow);
  if (startRow !== null && endRow !== null) return rowRange(startRow, endRow);
  return null;
}
export function formatRange(range: GridRange): string {
  const { columns, rows } = normalizeRange(range);
  if (!columns && rows) return `${rows.start + 1}:${rows.end + 1}`;
  if (columns && !rows)
    return `${formatColumn(columns.start)}:${formatColumn(columns.end)}`;
  if (!columns || !rows) fail('whole sheet has no A1 address');
  const start = formatAddress({ column: columns.start, row: rows.start });
  const end = formatAddress({ column: columns.end, row: rows.end });
  return start === end ? start : `${start}:${end}`;
}
function intersectSpan(left: Maybe, right: Maybe): Maybe | false {
  if (left === null) return right;
  if (right === null) return left;
  const start = left.start > right.start ? left.start : right.start;
  const end = left.end < right.end ? left.end : right.end;
  return start > end ? false : { start, end };
}
export function intersectRanges(a: GridRange, b: GridRange): GridRange | null {
  const left = normalizeRange(a);
  const right = normalizeRange(b);
  const columns = intersectSpan(left.columns, right.columns);
  const rows = intersectSpan(left.rows, right.rows);
  if (columns === false || rows === false) return null;
  return { columns, rows };
}
const inSpan = (span: Maybe, index: number) =>
  !span || (index >= span.start && index <= span.end);
export function rangeContainsCell(range: GridRange, at: CellAddress): boolean {
  const address = assertCell(at);
  const { columns, rows } = normalizeRange(range);
  return inSpan(columns, address.column) && inSpan(rows, address.row);
}
export function cellCount(range: GridRange): number | null {
  const { columns, rows } = normalizeRange(range);
  if (!columns || !rows) return null;
  const width = columns.end - columns.start + 1;
  const height = rows.end - rows.start + 1;
  return safeProduct(width, height);
}
function inclusiveVisible(span: VS, maxIndex: number): Span | null {
  assertSafe(span.start, 'visible start');
  assertSafe(span.end, 'visible end');
  const outside =
    span.start < 0 || span.end < span.start || span.end > maxIndex + 1;
  if (outside) fail('visible span is outside the sheet');
  if (span.start === span.end) return null;
  return { start: span.start, end: span.end - 1 };
}
export function viewportRange(columns: VS, rows: VS): GridRange | null {
  const columnSpan = inclusiveVisible(columns, MAX_COLUMN_INDEX);
  const rowSpan = inclusiveVisible(rows, MAX_ROW_INDEX);
  if (!columnSpan || !rowSpan) return null;
  return { columns: columnSpan, rows: rowSpan };
}
export function clipRangeToViewport(range: GridRange, x: VS, y: VS) {
  const visible = viewportRange(x, y);
  return visible ? intersectRanges(range, visible) : null;
}
export function selectCell(cell: CellAddress): CellSelection {
  const address = assertCell(cell);
  return { anchor: address, focus: address };
}
export function selectionRange(selection: CellSelection): GridRange {
  return rectRange(selection.anchor, selection.focus);
}
export function moveSelection(
  selection: CellSelection,
  columnDelta: number,
  rowDelta: number,
  extend: boolean
): CellSelection {
  const anchor = assertCell(selection.anchor);
  const focus = assertCell(selection.focus);
  assertSafe(columnDelta, 'column delta');
  assertSafe(rowDelta, 'row delta');
  const next = {
    column: clampIndex(focus.column, columnDelta, MAX_COLUMN_INDEX),
    row: clampIndex(focus.row, rowDelta, MAX_ROW_INDEX),
  };
  return extend ? { anchor, focus: next } : { anchor: next, focus: next };
}
export class SparseGrid<T> {
  private readonly rows = new Map<number, Map<number, T>>();
  private occupied = 0;
  get size(): number {
    return this.occupied;
  }
  set(address: CellAddress, value: T): void {
    if (value === undefined) fail('cell value must be defined');
    const cell = assertCell(address);
    let row = this.rows.get(cell.row);
    if (!row) this.rows.set(cell.row, (row = new Map()));
    if (!row.has(cell.column)) this.occupied += 1;
    row.set(cell.column, value);
  }
  get(address: CellAddress): T | undefined {
    const cell = assertCell(address);
    return this.rows.get(cell.row)?.get(cell.column);
  }
  delete(address: CellAddress): boolean {
    const cell = assertCell(address);
    const row = this.rows.get(cell.row);
    if (!row?.delete(cell.column)) return false;
    if (row.size === 0) this.rows.delete(cell.row);
    this.occupied -= 1;
    return true;
  }
  usedRange(): GridRange | null {
    if (this.occupied === 0) return null;
    let minColumn = MAX_COLUMN_INDEX;
    let maxColumn = 0;
    let minRow = MAX_ROW_INDEX;
    let maxRow = 0;
    for (const [rowIndex, row] of this.rows) {
      minRow = Math.min(minRow, rowIndex);
      maxRow = Math.max(maxRow, rowIndex);
      for (const column of row.keys()) {
        minColumn = Math.min(minColumn, column);
        maxColumn = Math.max(maxColumn, column);
      }
    }
    return rectRange(
      { column: minColumn, row: minRow },
      { column: maxColumn, row: maxRow }
    );
  }
  *cellsIn(range: GridRange): Generator<OccupiedCell<T>> {
    const wanted = normalizeRange(range);
    for (const rowIndex of indexesOf(wanted.rows, this.rows.keys())) {
      const row = this.rows.get(rowIndex);
      if (!row) continue;
      for (const column of indexesOf(wanted.columns, row.keys())) {
        const value = row.get(column);
        if (value !== undefined) yield { column, row: rowIndex, value };
      }
    }
  }
}
