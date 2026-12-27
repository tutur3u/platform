import {
  hasForm,
  isObject,
  type Json,
  keep,
  readObject,
} from './plain-json.ts';

/**
 * A workbook in the form of the web app: each cell holds what was typed, never
 * a result. The limits are the ones of the web app's editor and its files.
 */
export const SHEET_FORMAT = 1;
export const SHEET_MOST = {
  sheets: 32,
  rows: 100_000,
  columns: 256,
  cells: 200_000,
  cell: 32_767,
  name: 200,
};

const ADDRESS = /^([A-Z]{1,2})([1-9]\d{0,5})$/;

/** Column and row of "B12", counted from 1. Null if it isn't written so. */
export function placeOf(
  address: string
): { column: number; row: number } | null {
  const [, letters, digits] = ADDRESS.exec(address) ?? [];
  if (!letters || !digits) return null;
  let column = 0;
  for (const letter of letters)
    column = column * 26 + letter.charCodeAt(0) - 64;
  return { column, row: Number(digits) };
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= SHEET_MOST.name;
const isCount = (value: unknown, most: number): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= most;

type Cell = { column: number; row: number; source: string };

function readSheet(sheet: unknown): {
  id: string;
  name: string;
  cells: Cell[];
} {
  if (!isObject(sheet)) throw new Error('no sheet');
  const { id, name, columnCount, rowCount, cells, literals } = sheet;
  if (!isName(id) || !isName(name)) throw new Error('a sheet without a name');
  if (
    !isCount(columnCount, SHEET_MOST.columns) ||
    !isCount(rowCount, SHEET_MOST.rows)
  )
    throw new Error('not a size');
  if (!isObject(cells)) throw new Error('no cells');
  const found: Cell[] = [];
  for (const [address, source] of Object.entries(cells)) {
    const place = placeOf(address);
    if (!place || place.column > columnCount || place.row > rowCount)
      throw new Error('a cell outside the sheet');
    if (typeof source !== 'string' || source.length > SHEET_MOST.cell)
      throw new Error('not a cell');
    found.push({ ...place, source });
  }
  if (literals !== undefined) {
    if (!isObject(literals)) throw new Error('not built like a sheet');
    for (const [address, is] of Object.entries(literals))
      if (is !== true || !Object.hasOwn(cells, address))
        throw new Error('not built like a sheet');
  }
  return { id, name, cells: found };
}

/** The names of the sheets, then each row as a line, as somebody reads it. */
function* wordsOf(sheets: ReturnType<typeof readSheet>[]): Generator<string> {
  for (const { cells } of sheets) {
    cells.sort((a, b) => a.row - b.row || a.column - b.column);
    let row = 0;
    let line: string[] = [];
    for (const cell of cells) {
      if (cell.row !== row) {
        yield line.join(' ');
        line = [];
        row = cell.row;
      }
      line.push(cell.source);
    }
    yield line.join(' ');
  }
  for (const { name } of sheets) yield name;
}

export function readSheetContent(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): { content: string; text: string } {
  const root: Json = readObject(given, longest, clean);
  hasForm(root, SHEET_FORMAT);
  const { sheets, activeSheetId } = root;
  if (!Array.isArray(sheets) || !isCount(sheets.length, SHEET_MOST.sheets))
    throw new Error('no sheets');
  const all = sheets.map(readSheet);
  if (all.reduce((sum, { cells }) => sum + cells.length, 0) > SHEET_MOST.cells)
    throw new Error('too many cells');
  const ids = new Set(all.map(({ id }) => id));
  if (ids.size !== all.length) throw new Error('a sheet twice');
  if (typeof activeSheetId !== 'string' || !ids.has(activeSheetId))
    throw new Error('no open sheet');
  return keep(root, longest, wordsOf(all));
}
