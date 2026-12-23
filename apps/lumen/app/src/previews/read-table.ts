import type { Worksheet } from 'exceljs';
import { openWorkbook } from '../data/document-parse';
import { cellShown } from '../data/sheet-cell';
import { csvTable, decodeText } from './csv';
import { DAY } from './table-shape';
import { type NumberLook, TABLE_LIMITS, type TableCell, type TableColumn, type TablePreview, type TableSheet } from './table-types';

const LETTER = (index: number): string => index < 26 ? String.fromCharCode(65 + index) : LETTER(Math.floor(index / 26) - 1) + String.fromCharCode(65 + index % 26);

/** How Excel would write a number, as far as a reader needs it: decimals, thousands, percent and what stands around it. */
export function lookOf(format: string, value: number): NumberLook & { scale: number } {
  const [positive = ''] = format.split(';');
  const currency = /\[\$([^\]-]*)[^\]]*\]/.exec(positive);
  const plain = positive.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]/g, '').replace(/[_*]./g, '');
  const general = !plain || /^general$/i.test(plain) || plain === '@';
  const written = String(Math.abs(value));
  // A fraction or a power has a form of its own, which is not needed to read the number.
  if (general || /[?/]|E[+-]/i.test(plain.replace(/"[^"]*"/g, ''))) {
    return { before: '', after: '', digits: written.includes('e') ? 6 : Math.min(6, written.split('.')[1]?.length ?? 0), grouped: false, scale: 1 };
  }
  const digits = /[0#][0#,]*(?:\.([0#]+))?/.exec(plain.replace(/"[^"]*"|\\./g, (part) => ' '.repeat(part.length)));
  const words = (text: string) => text.replace(/"([^"]*)"|\\(.)|[()]/g, (_, quoted?: string, one?: string) => quoted ?? one ?? '').replace(/%/g, '').trim();
  const [start, stop] = digits ? [digits.index, digits.index + digits[0].length] : [plain.length, plain.length];
  const percent = /%/.test(plain.replace(/"[^"]*"/g, ''));
  const after = words(plain.slice(stop));
  return {
    before: words(plain.slice(0, start)) || (currency && start === 0 && !after ? currency[1]! : ''), after: percent ? `%${after && ` ${after}`}` : after,
    digits: Math.min(6, digits?.[1]?.length ?? 0), grouped: /#,##|0,0/.test(plain), scale: percent ? 100 : 1,
  };
}

/** One sheet. Its names stand in the first row that fills most of its columns with words. */
function sheetTable(sheet: Worksheet, left: { cells: number; letters: number }): TableSheet {
  const looks: NumberLook[] = [];
  const known = new Map<string, number>();
  const found: { at: number; cells: TableCell[] }[] = [];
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
      if (typeof shown === 'string') { cells[column - 1] = shown.length > TABLE_LIMITS.cell ? `${shown.slice(0, TABLE_LIMITS.cell)}…` : shown; return; }
      const { scale, ...look } = lookOf(shown.format, shown.number);
      const key = JSON.stringify(look);
      if (!known.has(key)) { known.set(key, looks.length); looks.push(look); }
      cells[column - 1] = [Number((shown.number * scale).toPrecision(15)), known.get(key)!];
    });
    if (!last) return;
    total += 1;
    widest = Math.max(widest, last);
    const size = cells.reduce((sum, cell) => sum + (typeof cell === 'string' ? cell.length : 8), 0);
    if (found.length !== total - 1 || found.length > TABLE_LIMITS.rows || left.cells < cells.length || left.letters < size) return;
    left.cells -= cells.length;
    left.letters -= size;
    found.push({ at, cells });
  });
  const filled = (cells: TableCell[]) => cells.filter((cell) => cell !== '');
  const usual = found.slice(0, 200).map(({ cells }) => filled(cells).length).sort((a, b) => b - a)[Math.floor(Math.min(found.length, 200) / 4)] ?? 0;
  // A title above the names is short, and rows of data hold numbers or days.
  const names = found.slice(0, 20).findIndex(({ cells }) => {
    const all = filled(cells);
    return all.length >= Math.max(1, usual * 0.6) && all.every((cell) => typeof cell === 'string' && !DAY.test(cell));
  });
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
      if (typeof cell !== 'string') numbers += 1;
      else if (DAY.test(cell)) dates += 1;
      else texts += 1;
    }
    // A letter as in Excel stands in for a missing name.
    return { name: String(header[column] ?? '') || LETTER(column), kind: numbers > dates + texts ? 'number' : dates && !numbers && !texts ? 'date' : 'text' };
  });
  return {
    name: sheet.name, columns, looks, at: rows.map(({ at }) => at),
    rows: rows.map(({ cells }) => Array.from({ length: width }, (_, column) => cells[column] ?? '')),
    above: found.slice(0, Math.max(0, names)).map(({ cells }) => filled(cells).map((cell) => typeof cell === 'string' ? cell : String(cell[0])).join(' · ')),
    total: total - first, moreColumns: widest - width,
  };
}

/** A CSV or Excel file as tables. Runs in the process that reads documents. */
export async function readTable(bytes: Buffer, kind: 'csv' | 'xlsx'): Promise<TablePreview> {
  if (kind === 'csv') return { sheets: [csvTable(decodeText(bytes))], more: 0 };
  const { worksheets } = await openWorkbook(bytes);
  const left = { cells: TABLE_LIMITS.cells, letters: TABLE_LIMITS.letters };
  const seen = worksheets.filter((sheet) => sheet.state === 'visible' || sheet.state === undefined);
  const shown = seen.slice(0, TABLE_LIMITS.sheets);
  return { sheets: shown.map((sheet) => sheetTable(sheet, left)), more: seen.length - shown.length };
}
