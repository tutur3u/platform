import type { Cell } from 'exceljs';
import { momentOf } from '../chat-files/number-format';
import { notRead, oneLine } from './file-about';

/** What exceljs keeps of a cell. `said`: a result that is a text, a yes or no, or an error. `raw`: a number as the file has it. */
interface Kept { raw?: number; type: number; formula?: string; shareType?: string; sharedFormula?: string; result?: unknown; text?: unknown; value?: unknown; said?: unknown }
interface Reader { model: Kept; t?: string; parseClose(name: string): boolean }
const [LINK, FORMULA] = [5, 6];

/**
 * exceljs does not tell an empty result from none, and makes a date of any result in a cell that is written as one.
 * So the result is kept once more as the file has it.
 */
export async function keepResults() {
  const { default: reader } = await import('exceljs/lib/xlsx/xform/sheet/cell-xform.js') as { default: { prototype: Reader; kept?: true } };
  if (reader.kept) return;
  reader.kept = true;
  const { default: book } = await import('exceljs/lib/xlsx/xform/book/workbook-properties-xform.js') as { default: { prototype: { model?: { date1904?: boolean }; parseOpen(node: { name: string; attributes: Record<string, string> }): boolean } } };
  const open = book.prototype.parseOpen;
  book.prototype.parseOpen = function (node) {
    const more = open.call(this, node);
    // exceljs knows only "1". LibreOffice writes "true", and every day would be four years off.
    if (this.model && node.attributes?.date1904 === 'true') this.model.date1904 = true;
    return more;
  };
  const { default: formats } = await import('exceljs/lib/xlsx/xform/style/numfmt-xform.js') as { default: { prototype: { model?: { formatCode?: string }; parseOpen(node: { attributes: Record<string, string> }): boolean } } };
  const openFormat = formats.prototype.parseOpen;
  formats.prototype.parseOpen = function (node) {
    const more = openFormat.call(this, node);
    // As the file has it: without its "\" the "m" of "0 \k\m" looks like a month.
    if (this.model && node.attributes?.formatCode) this.model.formatCode = node.attributes.formatCode;
    return more;
  };
  const { default: known } = await import('exceljs/lib/xlsx/defaultnumformats.js') as { default: Record<number, { f?: string }> };
  // Excel's own format for a day with a time has only a number in a file. exceljs puts its "h" in quotes, as if it were a word.
  known[22] = { f: 'm/d/yy h:mm' };
  const close = reader.prototype.parseClose;
  reader.prototype.parseClose = function (name) {
    const empty = name === 'c' && this.t === 'str' && !this.model.value;
    const raw = name === 'c' && /^n?$/.test(this.t ?? '') && this.model.value ? Number(this.model.value) : NaN;
    // A strict file can hold the day itself, and exceljs takes its year for a number.
    const iso = name === 'c' && this.t === 'd' && typeof this.model.value === 'string' ? this.model.value : '';
    const more = close.call(this, name);
    if (name === 'c' && this.model.type === FORMULA && /^(?:str|b|e)$/.test(this.t ?? '')) this.model.said = empty ? '' : this.model.result;
    if (Number.isFinite(raw)) this.model.raw = raw;
    if (iso) this.model.said = iso.replace('T', ' ');
    return more;
  };
}

const DAY = 86_400_000;
/** A day, a time or a length of time in one fixed form. */
function dayWords(days: number, format: string, from1904: boolean) {
  const found = momentOf(days, format, from1904);
  if (!found) return String(days);
  const { ms, clock: { lasting, day, time, seconds, digits } } = found;
  // Days before 1970 are counted backwards from there, and their hours are not.
  const of = lasting ? ms : ((ms % DAY) + DAY) % DAY;
  const parts = [of / 3_600_000, of / 60_000 % 60, ...(seconds ? [of / 1_000 % 60] : [])].map(Math.floor);
  const clock = `${parts.map((part) => String(part).padStart(2, '0')).join(':')}${digits ? `.${String(of % 1_000).padStart(3, '0').slice(0, digits)}` : ''}`;
  if (lasting) return `${days < 0 ? '-' : ''}${clock}`;
  return [...(/[ymd]/i.test(day) ? [new Date(ms).toISOString().split('T')[0]] : []), ...(time ? [clock] : [])].join(' ');
}

/** The number of a cell as the file has it. Undefined for everything else. */
export const cellNumber = (cell: Cell) => { const { raw, said } = cell.model as unknown as Kept; return said === undefined ? raw : undefined; };

/** What stands in a cell. Some programs leave it to Excel to work a formula out: then it is the formula, and never a guess. */
export function cellContent(cell: Cell): { value: unknown } | { formula: string } {
  const kept = cell.model as unknown as Kept;
  // exceljs makes a date of a number when its format has an "m", as in "0 km".
  const value = kept.said ?? kept.raw ?? (kept.type === FORMULA ? kept.result : kept.type === LINK ? kept.text : cell.value);
  const worked = kept.type === FORMULA || kept.type === LINK && (kept.formula ?? kept.shareType ?? kept.sharedFormula) !== undefined;
  if (!worked || value !== undefined && value !== null) return { value };
  // A formula can be written down once for many cells. One that then points out of the sheet has no words.
  try { return { formula: kept.formula ?? cell.formula ?? '' }; } catch { return { formula: '' }; }
}

function words(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((part: { text?: unknown }) => typeof part?.text === 'string' ? part.text : '').join('');
  return 'error' in value ? String(value.error) : '';
}

/** A cell as a text to search and to send. */
export function cellWords(cell: Cell): string {
  const [found, raw] = [cellContent(cell), cellNumber(cell)];
  // The mark stays, however long the formula is.
  if ('formula' in found) return `${found.formula && `=${found.formula.slice(0, 3_900)} `}[not calculated]`;
  return raw === undefined ? words(found.value) : dayWords(raw, cell.numFmt ?? '', cell.worksheet.workbook.properties.date1904);
}

/** A cell for a table: a number with the way it is written, a formula without a result, and everything else as words. */
export function cellShown(cell: Cell): string | { number: number; format: string } | { formula: string } {
  const [found, raw, format] = [cellContent(cell), cellNumber(cell), cell.numFmt ?? ''];
  if ('formula' in found) return { formula: `=${found.formula}` };
  if (raw === undefined) return typeof found.value === 'boolean' ? String(found.value).toUpperCase() : words(found.value);
  const when = momentOf(raw, format, cell.worksheet.workbook.properties.date1904);
  if (when) return cellWords(cell);
  // Excel takes no longer format, and a part of one can mean something else. Null: Excel has no day for this number.
  return { number: raw, format: when === null || format === 'General' || format.length > 255 ? '' : format };
}

/** What is read of an Excel file. */
export const SHEET_LIMITS = { sheets: 20, columns: 100, cell: 4_000 } as const;
/** The line that says what these left out, in the same words as for OpenDocument, or nothing. */
export function sheetsLeft({ sheets, wide, cells, end }: { sheets: number; wide: ReadonlySet<string>; cells: number; end: boolean }) {
  const names = [...wide].slice(0, 3).map((name) => `"${oneLine(name).slice(0, 60)}"`);
  const parts = [
    ...(sheets ? [`the sheets after the first ${SHEET_LIMITS.sheets} (${sheets} more)`] : []),
    ...(names.length ? [`the columns after the first ${SHEET_LIMITS.columns} in ${names.join(' and ')}${wide.size > names.length ? ` and ${wide.size - names.length} more sheets` : ''}`] : []),
    ...(cells ? [`the rest of ${cells} ${cells === 1 ? 'cell' : 'cells'} with more than ${SHEET_LIMITS.cell.toLocaleString('en')} characters`] : []),
    ...(end ? ['the end of the file, which is too long'] : []),
  ];
  return parts.length ? `${notRead(parts).join(': ')}\n\n` : '';
}
