import type { Cell } from 'exceljs';

/** What exceljs keeps of a cell. `said`: a result that is a text, a yes or no, or an error. `raw`: a number as the file has it. */
interface Kept { raw?: number; type: number; formula?: string; shareType?: string; sharedFormula?: string; result?: unknown; text?: unknown; value?: unknown; said?: unknown }
interface Reader { model: Kept; t?: string; parseClose(name: string): boolean }
const [LINK, FORMULA] = [5, 6];
const DAY = 86_400_000;
const unquoted = (format: string) => format.replace(/"[^"]*"|\\.|[_*]./g, '');
/** What says how a number is written, without words, colors and conditions. */
const letters = (format: string) => unquoted(format).replace(/\[[^\]]*\]/g, '');
const lasting = (format: string) => /\[(?:h+|m+|s+)\]/i.test(unquoted(format));
const dated = (format: string) => lasting(format) || /[ymdhs]/i.test(letters(format));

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

/** A day, a time or a length of time in one fixed form. A file has only a number of days for it, and knows no time zone. */
function dayWords(days: number, format: string, from1904: boolean) {
  const own = unquoted(format);
  const digits = Math.min(3, /s\]?\.(0+)/i.exec(own)?.[1]?.length ?? 0);
  // Days are stored as fractions, so a full second can be a hair less.
  const unit = 10 ** (3 - digits);
  const time = Math.round(Math.abs(days) * DAY / unit) * unit;
  const clock = (ms: number) => {
    const parts = [ms / 3_600_000, ms / 60_000 % 60, ...(/s/i.test(own) ? [ms / 1_000 % 60] : [])].map((part) => String(Math.floor(part)).padStart(2, '0'));
    return `${parts.join(':')}${digits ? `.${String(ms % 1_000).padStart(3, '0').slice(0, digits)}` : ''}`;
  };
  if (lasting(format)) return `${days < 0 ? '-' : ''}${clock(time)}`;
  const bare = letters(format).replace(/AM\/PM|A\/P/gi, '');
  const timed = /[hs]/i.test(bare);
  // Beside hours and seconds an "m" is a minute.
  const shown = [];
  if (/[ymd]/i.test(bare.replace(/h+[^a-z]*m+|m+[^a-z]*s+/gi, ''))) {
    // The first of March 1900 is day 61: Excel counts a 29 February that never was.
    const whole = Math.floor(timed ? time / DAY : days) + (from1904 || days >= 60 ? 0 : 1);
    const day = new Date(Date.UTC(from1904 ? 1904 : 1899, from1904 ? 0 : 11, from1904 ? 1 : 30) + whole * DAY);
    // Excel shows no day for a number like this either.
    if (days < 0 || !from1904 && days < 1 || Number.isNaN(day.getTime())) return String(days);
    shown.push(day.toISOString().split('T')[0]);
  }
  if (timed) shown.push(clock(time % DAY));
  return days < 0 ? String(days) : shown.join(' ');
}

/** What stands in a cell. Some programs leave it to Excel to work a formula out: then it is the formula, and never a guess. */
export function cellContent(cell: Cell): { value: unknown } | { formula: string } {
  const kept = cell.model as unknown as Kept;
  // exceljs takes the "m" of "0 km" for a month.
  const plain = kept.raw !== undefined && !dated(cell.numFmt ?? '') ? kept.raw : undefined;
  const value = kept.said ?? plain ?? (kept.type === FORMULA ? kept.result : kept.type === LINK ? kept.text : cell.value);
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
  const [found, { raw }] = [cellContent(cell), cell.model as unknown as Kept];
  // The mark stays, however long the formula is.
  if ('formula' in found) return `${found.formula && `=${found.formula.slice(0, 3_900)} `}[not calculated]`;
  return raw !== undefined && dated(cell.numFmt ?? '') ? dayWords(raw, cell.numFmt, cell.worksheet.workbook.properties.date1904) : words(found.value);
}

/** A cell for a table: a number with the way it is written, and everything else as words. */
export function cellShown(cell: Cell): string | { number: number; format: string } {
  const format = cell.numFmt ?? '';
  const found = cellContent(cell);
  if ('formula' in found || dated(format) || typeof found.value !== 'number') return cellWords(cell);
  return { number: found.value, format };
}
