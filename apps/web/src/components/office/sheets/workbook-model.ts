import {
  type CellAddress,
  formatAddress,
  type GridRange,
  MAX_COLUMN_INDEX,
  MAX_ROW_INDEX,
  parseAddress,
  SparseGrid,
} from '@tuturuuu/office-sheets-core/grid';

/**
 * Serializable workbook document. Cells are sparse and keyed by A1 address;
 * each value is the raw source the user typed, so a formula is stored as
 * `=SUM(A1:A4)` and never as a computed result. Evaluation is injected by the
 * caller (see `SheetsEvaluator`).
 *
 * `literals` marks cells whose source is text even though it starts with `=`,
 * such as an imported CSV field. The source keeps its original characters and
 * is never evaluated. A worksheet without `literals` treats every `=` source
 * as a formula, so documents stored without the field read the same way.
 */
export interface SheetsWorksheet {
  readonly id: string;
  readonly name: string;
  /** Number of columns, at least 1. */
  readonly columnCount: number;
  /** Number of rows, at least 1. */
  readonly rowCount: number;
  readonly cells: Readonly<Record<string, string>>;
  /** A1 keys of stored cells whose formula-like source is literal text. */
  readonly literals?: Readonly<Record<string, true>>;
}

export interface SheetsWorkbook {
  readonly sheets: readonly SheetsWorksheet[];
  readonly activeSheetId: string;
}

export interface SheetsWorksheetBounds {
  readonly columnCount: number;
  readonly rowCount: number;
}

export const DEFAULT_WORKSHEET_BOUNDS: SheetsWorksheetBounds = {
  columnCount: 26,
  rowCount: 1000,
};

function boundedCount(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1) return 1;
  return value > max + 1 ? max + 1 : value;
}

export function createWorksheet(
  id: string,
  name: string,
  bounds: SheetsWorksheetBounds = DEFAULT_WORKSHEET_BOUNDS
): SheetsWorksheet {
  return {
    id,
    name,
    columnCount: boundedCount(bounds.columnCount, MAX_COLUMN_INDEX),
    rowCount: boundedCount(bounds.rowCount, MAX_ROW_INDEX),
    cells: {},
  };
}

export function isCellInWorksheet(
  sheet: SheetsWorksheet,
  cell: CellAddress
): boolean {
  return (
    cell.column >= 0 &&
    cell.row >= 0 &&
    cell.column < sheet.columnCount &&
    cell.row < sheet.rowCount
  );
}

export function activeWorksheet(workbook: SheetsWorkbook): SheetsWorksheet {
  const sheet =
    workbook.sheets.find((item) => item.id === workbook.activeSheetId) ??
    workbook.sheets[0];
  if (!sheet) throw new RangeError('workbook has no sheets');
  return sheet;
}

export function cellSource(sheet: SheetsWorksheet, cell: CellAddress): string {
  return sheet.cells[formatAddress(cell)] ?? '';
}

export function isFormulaSource(source: string): boolean {
  return source.length > 1 && source.startsWith('=');
}

/** True when the cell's source is stored as literal text. */
export function isLiteralCell(
  sheet: SheetsWorksheet,
  cell: CellAddress
): boolean {
  return sheet.literals?.[formatAddress(cell)] === true;
}

/** True when the cell holds a formula an evaluator may run. */
export function isFormulaCell(
  sheet: SheetsWorksheet,
  cell: CellAddress
): boolean {
  const source = cellSource(sheet, cell);
  return isFormulaSource(source) && !isLiteralCell(sheet, cell);
}

/** Literal marks left after dropping `keys`; undefined once none is left. */
function remainingLiterals(
  current: SheetsWorksheet['literals'],
  keys: readonly string[]
): SheetsWorksheet['literals'] {
  if (!current || !keys.some((key) => current[key])) return current;
  const literals = { ...current };
  for (const key of keys) delete literals[key];
  return Object.keys(literals).length > 0 ? literals : undefined;
}

type MutableWorksheet = {
  -readonly [K in keyof SheetsWorksheet]: SheetsWorksheet[K];
};

function replaceLiterals(
  sheet: SheetsWorksheet,
  cells: Readonly<Record<string, string>>,
  keys: readonly string[]
): SheetsWorksheet {
  const next: MutableWorksheet = { ...sheet, cells };
  const literals = remainingLiterals(sheet.literals, keys);
  if (literals) next.literals = literals;
  else delete next.literals;
  return next;
}

/**
 * Stores raw source; an empty string removes the cell. A changed source is
 * typed input, so any literal mark on the cell is dropped.
 */
export function setCellSource(
  workbook: SheetsWorkbook,
  sheetId: string,
  cell: CellAddress,
  source: string
): SheetsWorkbook {
  return replaceSheet(workbook, sheetId, (sheet) => {
    if (!isCellInWorksheet(sheet, cell)) return sheet;
    const key = formatAddress(cell);
    if ((sheet.cells[key] ?? '') === source) return sheet;
    const cells = { ...sheet.cells };
    if (source === '') delete cells[key];
    else cells[key] = source;
    return replaceLiterals(sheet, cells, [key]);
  });
}

/** Removes every occupied cell inside `range`, visiting only stored cells. */
export function clearRange(
  workbook: SheetsWorkbook,
  sheetId: string,
  range: GridRange
): SheetsWorkbook {
  return replaceSheet(workbook, sheetId, (sheet) => {
    const doomed = [...worksheetGrid(sheet).cellsIn(range)];
    if (doomed.length === 0) return sheet;
    const cells = { ...sheet.cells };
    const keys = doomed.map((cell) => formatAddress(cell));
    for (const key of keys) delete cells[key];
    return replaceLiterals(sheet, cells, keys);
  });
}

function replaceSheet(
  workbook: SheetsWorkbook,
  sheetId: string,
  update: (sheet: SheetsWorksheet) => SheetsWorksheet
): SheetsWorkbook {
  let changed = false;
  const sheets = workbook.sheets.map((sheet) => {
    if (sheet.id !== sheetId) return sheet;
    const next = update(sheet);
    changed ||= next !== sheet;
    return next;
  });
  return changed ? { ...workbook, sheets } : workbook;
}

export function addWorksheet(
  workbook: SheetsWorkbook,
  sheet: SheetsWorksheet
): SheetsWorkbook {
  if (workbook.sheets.some((item) => item.id === sheet.id)) {
    throw new RangeError('duplicate sheet id');
  }
  return { sheets: [...workbook.sheets, sheet], activeSheetId: sheet.id };
}

export function setActiveWorksheet(
  workbook: SheetsWorkbook,
  sheetId: string
): SheetsWorkbook {
  if (workbook.activeSheetId === sheetId) return workbook;
  if (!workbook.sheets.some((sheet) => sheet.id === sheetId)) return workbook;
  return { ...workbook, activeSheetId: sheetId };
}

/** Sparse index of a worksheet's stored cells; unparseable keys are skipped. */
export function worksheetGrid(sheet: SheetsWorksheet): SparseGrid<string> {
  const grid = new SparseGrid<string>();
  for (const [key, source] of Object.entries(sheet.cells)) {
    const address = parseAddress(key);
    if (address && source !== '' && isCellInWorksheet(sheet, address)) {
      grid.set(address, source);
    }
  }
  return grid;
}
