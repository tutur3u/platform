import type { Worksheet } from 'exceljs';
import { openWorkbook } from '../data/document-parse';
import { cellShown } from '../data/sheet-cell';
import { csvTable, decodeText } from './csv';
import { DAY } from './table-shape';
import { cellPlain, type ExcelLook, TABLE_LIMITS, type TableCell, type TableColumn, type TablePreview, type TableSheet } from './table-types';

const LETTER = (index: number): string => index < 26 ? String.fromCharCode(65 + index) : LETTER(Math.floor(index / 26) - 1) + String.fromCharCode(65 + index % 26);

/** A time as the reader writes it, as "09:30" or "36:00". */
const CLOCK = /^-?\d+:\d\d(?::\d\d(?:\.\d+)?)?$/;

const hidden = ({ state }: Worksheet) => Boolean(state && state !== 'visible');

const filled = (cells: TableCell[]) => cells.filter((cell) => cell !== '');

/** Rows of data hold numbers or days. Times can be names, as in a timetable, but not all of them. */
const onlyWords = (cells: TableCell[]) => cells.every((cell) => typeof cell === 'string' && !DAY.test(cell)) && cells.some((cell) => !CLOCK.test(cellPlain(cell)));

/**
 * Which row holds the names: the first one that fills most of the columns with words. What stands above it is a title. A row
 * there with numbers is one only when it is less full than the others and than the names, and when it is a single cell or an
 * empty row follows somewhere before the names. Otherwise it is data, and the table has no names. -1 is none.
 */
function namesAt(rows: { at: number; cells: TableCell[] }[]) {
  const usual = rows.slice(0, 200).map(({ cells }) => cells.length).sort((a, b) => b - a)[Math.floor(Math.min(rows.length, 200) / 4)] ?? 0;
  let above = 0;
  let joined = false;
  for (const [index, { at, cells }] of rows.slice(0, 20).entries()) {
    if (index && at > rows[index - 1]!.at + 1) joined = false;
    if (!onlyWords(cells)) {
      if (cells.length >= usual) return -1;
      above = Math.max(above, cells.length);
      joined ||= cells.length > 1;
    } else if (cells.length >= usual * 0.6) return !joined && cells.length > above ? index : -1;
  }
  return -1;
}

/** One sheet. */
function sheetTable(sheet: Worksheet, left: { cells: number; letters: number }): TableSheet {
  const looks: ExcelLook[] = [];
  const known = new Map<string, number>();
  const found: { at: number; cells: TableCell[] }[] = [];
  const long: [number, number][] = [];
  let [total, widest] = [0, 0];
  const room = left.cells;
  sheet.eachRow((row, at) => {
    const cells: TableCell[] = [];
    let last = 0;
    row.eachCell((cell, column) => {
      const shown = cellShown(cell);
      if (shown === '') return;
      last = Math.max(last, column);
      if (column > TABLE_LIMITS.columns) return;
      while (cells.length < column) cells.push('');
      if (typeof shown === 'string' || 'formula' in shown) {
        const words = cellPlain(shown);
        const kept = words.length > TABLE_LIMITS.cell ? `${words.slice(0, TABLE_LIMITS.cell)}…` : words;
        if (kept !== words) long.push([at, column - 1]);
        cells[column - 1] = typeof shown === 'string' ? kept : { formula: kept };
        return;
      }
      const { number, format } = shown;
      if (!known.has(format)) { known.set(format, looks.length); looks.push({ format }); left.letters -= format.length; }
      cells[column - 1] = [number, known.get(format)!];
    });
    if (!last) return;
    total += 1;
    widest = Math.max(widest, last);
    const size = cells.reduce((sum, cell) => sum + (Array.isArray(cell) ? 8 : cellPlain(cell).length), 0);
    if (found.length !== total - 1 || found.length > TABLE_LIMITS.rows || left.cells < cells.length || left.letters < size) return;
    left.cells -= cells.length;
    left.letters -= size;
    found.push({ at, cells });
  });
  const names = namesAt(found.map(({ at, cells }) => ({ at, cells: filled(cells) })));
  const first = names < 0 ? 0 : names + 1;
  const width = Math.min(widest, TABLE_LIMITS.columns);
  // Every row gets as many cells as the widest one, so one far cell makes all of them count.
  const rows = found.slice(first, first + Math.floor(room / Math.max(1, width)));
  left.cells = room - rows.length * width;
  const header = names < 0 ? [] : found[names]!.cells;
  const columns = Array.from({ length: width }, (_, column): TableColumn => {
    let [numbers, dates, texts] = [0, 0, 0];
    for (const { cells } of rows) {
      const cell = cells[column] ?? '';
      if (cell === '') continue;
      if (Array.isArray(cell)) numbers += 1;
      else if (typeof cell !== 'string') texts += 1;
      else if (DAY.test(cell)) dates += 1;
      else texts += 1;
    }
    // A letter as in Excel stands in for a missing name.
    return { name: cellPlain(header[column] ?? '') || LETTER(column), kind: numbers > dates + texts ? 'number' : dates && !numbers && !texts ? 'date' : 'text' };
  });
  return {
    name: sheet.name, ...(hidden(sheet) ? { hidden: true as const } : {}), columns, looks, at: rows.map(({ at }) => at),
    rows: rows.map(({ cells }) => Array.from({ length: width }, (_, column) => cells[column] ?? '')),
    above: found.slice(0, Math.max(0, names)).map(({ cells }) => filled(cells).map(cellPlain).join(' · ')),
    total: total - first, moreColumns: widest - width, ...(long.length ? { cut: long } : {}),
  };
}

/** A CSV or Excel file as tables. Runs in the process that reads documents. */
export async function readTable(bytes: Buffer, kind: 'csv' | 'xlsx'): Promise<TablePreview> {
  if (kind === 'csv') return { sheets: [csvTable(decodeText(bytes))], more: 0 };
  const { worksheets } = await openWorkbook(bytes);
  const left = { cells: TABLE_LIMITS.cells, letters: TABLE_LIMITS.letters };
  const shown = worksheets.slice(0, TABLE_LIMITS.sheets);
  // Those that Excel shows get the room first.
  const tables = new Map([...shown].sort((a, b) => Number(hidden(a)) - Number(hidden(b))).map((sheet) => [sheet, sheetTable(sheet, left)] as const));
  return { kind: 'sheet', sheets: shown.map((sheet) => tables.get(sheet)!), more: worksheets.length - shown.length };
}
