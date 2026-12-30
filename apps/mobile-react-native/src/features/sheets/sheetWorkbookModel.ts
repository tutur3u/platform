import {
  SHEET_CONTENT_SCHEMA,
  SHEET_CONTENT_SCHEMA_VERSION,
  SHEET_LIMITS,
  type SheetAddWorksheetResult,
  type SheetCellCoord,
  type SheetCellUpdateResult,
  type SheetContentV1,
  type SheetEditRejection,
  type SheetSavePayload,
  type SheetWorkbookModel,
  type SheetWorksheetModel,
  type SheetWorksheetV1,
} from './editTypes';
import { formatCellA1, parseCanonicalSheetKey } from './sheetAddress';

export {
  ORIGIN_CELL,
  cellsEqual,
  clampSheetCell,
  formatCellA1,
  parseCanonicalSheetKey,
  parseSheetAddress,
  parseSheetColumn,
  sheetColumnLabel,
} from './sheetAddress';

const KNOWN_WORKBOOK_KEYS = new Set(['activeSheetId', 'sheets']);
const KNOWN_SHEET_KEYS = new Set([
  'id',
  'name',
  'columnCount',
  'rowCount',
  'cells',
  'literals',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function ownHas(obj: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function setSafeProperty<T>(
  target: Record<string, T>,
  key: string,
  value: T
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function extractExtra(
  record: Record<string, unknown>,
  knownKeys: ReadonlySet<string>
): Readonly<Record<string, unknown>> {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!knownKeys.has(key)) {
      setSafeProperty(extra, key, value);
    }
  }
  return extra;
}

export function sheetContainsCell(
  sheet: SheetWorksheetModel,
  cell: SheetCellCoord
): boolean {
  return (
    Number.isInteger(cell.column) &&
    Number.isInteger(cell.row) &&
    cell.column >= 0 &&
    cell.row >= 0 &&
    cell.column < sheet.columnCount &&
    cell.row < sheet.rowCount
  );
}

export function getCellSource(
  sheet: SheetWorksheetModel,
  cell: SheetCellCoord
): string {
  const key = formatCellA1(cell);
  return ownHas(sheet.cells, key) ? (sheet.cells[key] ?? '') : '';
}

export function isCellLiteral(
  sheet: SheetWorksheetModel,
  cell: SheetCellCoord
): boolean {
  if (!sheet.literals) return false;
  const key = formatCellA1(cell);
  return ownHas(sheet.literals, key) && sheet.literals[key] === true;
}

export function isSheetFormulaSource(source: string): boolean {
  return source.length > 1 && source.startsWith('=');
}

export function isCellFormula(
  sheet: SheetWorksheetModel,
  cell: SheetCellCoord
): boolean {
  return (
    isSheetFormulaSource(getCellSource(sheet, cell)) &&
    !isCellLiteral(sheet, cell)
  );
}

export function getWorksheetById(
  workbook: SheetWorkbookModel,
  sheetId: string
): SheetWorksheetModel | null {
  return workbook.sheets.find((sheet) => sheet.id === sheetId) ?? null;
}

export function getActiveWorksheet(
  workbook: SheetWorkbookModel
): SheetWorksheetModel {
  return (
    workbook.sheets.find((sheet) => sheet.id === workbook.activeSheetId) ??
    workbook.sheets[0]!
  );
}

export function countWorkbookCells(workbook: SheetWorkbookModel): number {
  let total = 0;
  for (const sheet of workbook.sheets) {
    total += Object.keys(sheet.cells).length;
  }
  return total;
}

export function createEmptyWorksheet(
  id: string,
  name: string,
  columnCount: number = SHEET_LIMITS.defaultColumns,
  rowCount: number = SHEET_LIMITS.defaultRows
): SheetWorksheetModel {
  return {
    id,
    name,
    columnCount,
    rowCount,
    cells: {},
    literals: null,
    extra: {},
  };
}

export function createEmptyWorkbook(
  id: string,
  name: string
): SheetWorkbookModel {
  const firstSheet = createEmptyWorksheet(id, name);
  return {
    activeSheetId: firstSheet.id,
    sheets: [firstSheet],
    extra: {},
  };
}

/** Generates a version 4 UUID matching the web and Flutter sheet id scheme. */
export function createSheetId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  let hex = '';
  for (let i = 0; i < 16; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Whether the stored schema is supported by this editor.
 * Unknown/newer schemas stay read-only/unopened so they are never overwritten.
 */
export function hasSheetEditorSchema(params: {
  contentSchema: string;
  contentSchemaVersion: number;
  content: unknown;
}): boolean {
  if (params.contentSchema === '') {
    return params.content === null;
  }
  return (
    params.contentSchema === SHEET_CONTENT_SCHEMA &&
    params.contentSchemaVersion === SHEET_CONTENT_SCHEMA_VERSION
  );
}

function isBoundedText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= SHEET_LIMITS.maxText
  );
}

function parseBoundedCount(value: unknown, limit: number): number | null {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value)
  ) {
    return null;
  }
  return value >= 1 && value <= limit ? value : null;
}

function parseWorksheet(raw: unknown): SheetWorksheetModel | null {
  if (!isPlainRecord(raw)) return null;
  const id = raw['id'];
  const name = raw['name'];
  if (!isBoundedText(id) || !isBoundedText(name)) return null;

  const columnCount = parseBoundedCount(
    raw['columnCount'],
    SHEET_LIMITS.maxColumns
  );
  const rowCount = parseBoundedCount(raw['rowCount'], SHEET_LIMITS.maxRows);
  if (columnCount === null || rowCount === null) return null;

  const rawCells = raw['cells'];
  if (!isPlainRecord(rawCells)) return null;

  const cells: Record<string, string> = {};
  for (const [key, source] of Object.entries(rawCells)) {
    if (
      typeof source !== 'string' ||
      source.length > SHEET_LIMITS.maxCellChars
    ) {
      return null;
    }
    const coord = parseCanonicalSheetKey(key);
    if (!coord || coord.column >= columnCount || coord.row >= rowCount) {
      return null;
    }
    setSafeProperty(cells, key, source);
  }

  let literals: Record<string, true> | null = null;
  if (ownHas(raw, 'literals')) {
    const rawLiterals = raw['literals'];
    if (!isPlainRecord(rawLiterals)) return null;
    literals = {};
    for (const [key, flag] of Object.entries(rawLiterals)) {
      if (flag !== true || !ownHas(cells, key)) return null;
      setSafeProperty(literals, key, true);
    }
  }

  return {
    id,
    name,
    columnCount,
    rowCount,
    cells,
    literals,
    extra: extractExtra(raw, KNOWN_SHEET_KEYS),
  };
}

/**
 * Strictly parses sheet content v1. Returns null when any part cannot be read
 * completely so the caller opens read-only/unsupported and never overwrites it.
 * All unknown keys on the workbook and on every sheet are preserved verbatim.
 */
export function parseSheetWorkbookContent(
  content: unknown,
  createEmpty: () => SheetWorkbookModel
): SheetWorkbookModel | null {
  if (content === null) return createEmpty();
  if (!isPlainRecord(content)) return null;

  const rawSheets = content['sheets'];
  if (
    !Array.isArray(rawSheets) ||
    rawSheets.length === 0 ||
    rawSheets.length > SHEET_LIMITS.maxSheets
  ) {
    return null;
  }

  const sheets: SheetWorksheetModel[] = [];
  const ids = new Set<string>();
  let totalCells = 0;

  for (const item of rawSheets) {
    const sheet = parseWorksheet(item);
    if (!sheet || ids.has(sheet.id)) return null;
    ids.add(sheet.id);
    totalCells += Object.keys(sheet.cells).length;
    if (totalCells > SHEET_LIMITS.maxCells) return null;
    sheets.push(sheet);
  }

  const activeSheetId = content['activeSheetId'];
  if (typeof activeSheetId !== 'string' || !ids.has(activeSheetId)) {
    return null;
  }

  return {
    activeSheetId,
    sheets,
    extra: extractExtra(content, KNOWN_WORKBOOK_KEYS),
  };
}

/** Validates whether writing `source` to `cell` respects server sheet limits. */
export function validateCellEdit(
  workbook: SheetWorkbookModel,
  sheetId: string,
  cell: SheetCellCoord,
  source: string
): SheetEditRejection | null {
  const sheet = getWorksheetById(workbook, sheetId);
  if (!sheet || !sheetContainsCell(sheet, cell)) {
    return {
      kind: 'out-of-bounds',
      maxColumns: sheet?.columnCount ?? SHEET_LIMITS.maxColumns,
      maxRows: sheet?.rowCount ?? SHEET_LIMITS.maxRows,
    };
  }
  if (source.length > SHEET_LIMITS.maxCellChars) {
    return {
      kind: 'cell-too-long',
      maxChars: SHEET_LIMITS.maxCellChars,
      actualChars: source.length,
    };
  }
  const key = formatCellA1(cell);
  const existing = ownHas(sheet.cells, key);
  if (
    source.length > 0 &&
    !existing &&
    countWorkbookCells(workbook) >= SHEET_LIMITS.maxCells
  ) {
    return { kind: 'max-cells', maxCells: SHEET_LIMITS.maxCells };
  }
  return null;
}

function dropLiteralKey(
  current: Readonly<Record<string, true>> | null,
  key: string
): Readonly<Record<string, true>> | null {
  if (!current || !ownHas(current, key)) return current;
  const next: Record<string, true> = {};
  let remaining = 0;
  for (const [k, v] of Object.entries(current)) {
    if (k !== key) {
      setSafeProperty(next, k, v);
      remaining += 1;
    }
  }
  return remaining === 0 ? null : next;
}

/**
 * Stores raw text verbatim for one cell. Unchanged text is a no-op; empty text
 * removes the cell key; changing a cell drops only its literal mark.
 */
export function setWorkbookCellSource(
  workbook: SheetWorkbookModel,
  sheetId: string,
  cell: SheetCellCoord,
  source: string
): SheetCellUpdateResult {
  const sheet = getWorksheetById(workbook, sheetId);
  if (!sheet || !sheetContainsCell(sheet, cell)) {
    return {
      workbook,
      changed: false,
      rejection: {
        kind: 'out-of-bounds',
        maxColumns: sheet?.columnCount ?? SHEET_LIMITS.maxColumns,
        maxRows: sheet?.rowCount ?? SHEET_LIMITS.maxRows,
      },
    };
  }

  const key = formatCellA1(cell);
  const previous = ownHas(sheet.cells, key) ? (sheet.cells[key] ?? '') : '';
  if (previous === source) {
    return { workbook, changed: false, rejection: null };
  }

  const rejection = validateCellEdit(workbook, sheetId, cell, source);
  if (rejection) {
    return { workbook, changed: false, rejection };
  }

  const nextCells: Record<string, string> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    if (k !== key) setSafeProperty(nextCells, k, v);
  }
  if (source.length > 0) setSafeProperty(nextCells, key, source);

  const nextSheet: SheetWorksheetModel = {
    ...sheet,
    cells: nextCells,
    literals: dropLiteralKey(sheet.literals, key),
  };

  return {
    workbook: {
      ...workbook,
      sheets: workbook.sheets.map((item) =>
        item.id === sheetId ? nextSheet : item
      ),
    },
    changed: true,
    rejection: null,
  };
}

/** Changes `activeSheetId` without counting as a content edit. */
export function setActiveWorksheet(
  workbook: SheetWorkbookModel,
  sheetId: string
): SheetWorkbookModel {
  if (
    workbook.activeSheetId === sheetId ||
    !getWorksheetById(workbook, sheetId)
  ) {
    return workbook;
  }
  return { ...workbook, activeSheetId: sheetId };
}

export function canAddWorksheet(workbook: SheetWorkbookModel): boolean {
  return workbook.sheets.length < SHEET_LIMITS.maxSheets;
}

/** Appends a worksheet and activates it; refused past `SHEET_LIMITS.maxSheets`. */
export function addWorksheet(
  workbook: SheetWorkbookModel,
  sheet: SheetWorksheetModel
): SheetAddWorksheetResult {
  if (!canAddWorksheet(workbook)) {
    return {
      workbook,
      added: false,
      rejection: { kind: 'max-sheets', maxSheets: SHEET_LIMITS.maxSheets },
    };
  }
  if (getWorksheetById(workbook, sheet.id)) {
    return { workbook, added: false, rejection: null };
  }
  return {
    workbook: {
      ...workbook,
      sheets: [...workbook.sheets, sheet],
      activeSheetId: sheet.id,
    },
    added: true,
    rejection: null,
  };
}

/** Serializes the workbook back to sheet content v1, preserving every unknown key. */
export function serializeSheetWorkbook(
  workbook: SheetWorkbookModel
): SheetContentV1 {
  const sheets: SheetWorksheetV1[] = workbook.sheets.map((sheet) => {
    const out: Record<string, unknown> = {};
    setSafeProperty(out, 'id', sheet.id);
    setSafeProperty(out, 'name', sheet.name);
    setSafeProperty(out, 'columnCount', sheet.columnCount);
    setSafeProperty(out, 'rowCount', sheet.rowCount);
    setSafeProperty(out, 'cells', { ...sheet.cells });
    if (sheet.literals !== null) {
      setSafeProperty(out, 'literals', { ...sheet.literals });
    }
    for (const [key, value] of Object.entries(sheet.extra)) {
      if (!KNOWN_SHEET_KEYS.has(key)) setSafeProperty(out, key, value);
    }
    return out as SheetWorksheetV1;
  });

  const root: Record<string, unknown> = {};
  setSafeProperty(root, 'activeSheetId', workbook.activeSheetId);
  setSafeProperty(root, 'sheets', sheets);
  for (const [key, value] of Object.entries(workbook.extra)) {
    if (!KNOWN_WORKBOOK_KEYS.has(key)) setSafeProperty(root, key, value);
  }
  return root as SheetContentV1;
}

/** Builds the exact strict payload expected by the server save endpoint. */
export function buildSheetSavePayload(
  workbook: SheetWorkbookModel,
  baseRevision: number
): SheetSavePayload {
  return {
    content: serializeSheetWorkbook(workbook),
    content_schema_version: SHEET_CONTENT_SCHEMA_VERSION,
    base_revision: baseRevision,
    checkpoint: true,
  };
}
