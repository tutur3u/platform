const MINUS = /[\u2212\u2012\u2013](?=\s?[\d\p{Sc}])/gu;
const SPACES = /[\u00A0\u2009\u202F]/g;
const CURRENCY = '(?:\\p{Sc}|US\\$|USD|EUR|GBP|VND|VNĐ|AUD|SGD|JPY)';
const NUMBER = new RegExp(`^([-+]?)(${CURRENCY})?\\s?([-+]?)(\\d{1,3}(?:[ '’]\\d{3})+(?:[.,]\\d+)?|\\d[\\d.,]*)\\s?([^\\d.,()]{0,16})$`, 'iu');
const SCALE: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, B: 1e9, bn: 1e9, 'nghìn': 1e3, 'ngàn': 1e3, tr: 1e6, 'triệu': 1e6, 'tỷ': 1e9, 'tỉ': 1e9 };
const MONTH_NAME = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|tháng|thg|th)\b/i;
const NOTHING = /^(?:|[-–—]|n\/?a|\?)$/i;

export interface Unit { before: string; after: string }
export interface NumberColumn { values: (number | null)[]; unit: Unit }
interface Parts { sign: number; digits: string; unit: Unit; scale: number }

export const unitName = ({ before, after }: Unit) => `${before} ${after}`.trim();

/** A number with its unit where the table wrote it: "$1,200", "12%" or "5 kg". */
export function withUnit(value: number, { before, after }: Unit, language: string, short = false) {
  const number = new Intl.NumberFormat(language, short && Math.abs(value) >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 6 }).format(Math.abs(value));
  return `${value < 0 ? '-' : ''}${before}${/\w$/.test(before) ? ' ' : ''}${number}${after && !/^[%‰°]/.test(after) ? ' ' : ''}${after}`;
}

function split(cell: string): Parts | null {
  const text = cell.replace(SPACES, ' ').replace(MINUS, '-').trim();
  const owed = /^\((.+)\)$/.exec(text);
  const found = NUMBER.exec(owed?.[1] ?? text);
  if (!found || found[3] && found[1]) return null;
  let after = found[5]!.trim();
  if (MONTH_NAME.test(after) || after.startsWith('-') || after.startsWith('/')) return null;
  const word = Object.keys(SCALE).find((key) => after === key || after.startsWith(`${key} `) || new RegExp(`^${key}\\p{Sc}$`, 'u').test(after));
  if (word) after = after.slice(word.length).trim();
  return {
    sign: owed || found[1] === '-' || found[3] === '-' ? -1 : 1, digits: found[4]!.replace(/[ '’]/g, '').replace(/[.,]$/, ''),
    unit: { before: found[2] ?? '', after }, scale: word ? SCALE[word]! : 1,
  };
}

/** Which sign starts the decimals in these numbers. "1.234" alone does not tell, so `comma` says how the text around it is written. */
function decimalSign(all: string[], comma: boolean): '.' | ',' {
  for (const digits of all) {
    const [dots, commas] = [digits.split('.').length - 1, digits.split(',').length - 1];
    if (dots && commas) return digits.lastIndexOf('.') > digits.lastIndexOf(',') ? '.' : ',';
    if (dots > 1) return ',';
    if (commas > 1) return '.';
    const tail = /[.,](\d+)$/.exec(digits);
    if (tail && tail[1]!.length !== 3) return digits.includes('.') ? '.' : ',';
    if (tail && /^0/.test(digits)) return digits.includes('.') ? '.' : ',';
  }
  return comma ? ',' : '.';
}

/** A table column as numbers with one unit, or null when any cell is something else. Empty cells stay gaps, never zero. */
export function numberColumn(cells: string[], comma = false): NumberColumn | null {
  const parts: (Parts | null)[] = [];
  for (const cell of cells) {
    if (NOTHING.test(cell.trim())) { parts.push(null); continue; }
    const part = split(cell);
    if (!part) return null;
    parts.push(part);
  }
  const read = parts.filter((part) => part !== null);
  const units = new Map(read.filter(({ unit }) => unit.before || unit.after).map(({ unit }) => [unitName(unit), unit]));
  if (!read.length || units.size > 1) return null;
  const sign = decimalSign(read.map((part) => part.digits), comma);
  const shape = sign === '.' ? /^\d+(?:,\d{3})*(?:\.\d+)?$/ : /^\d+(?:\.\d{3})*(?:,\d+)?$/;
  const values: (number | null)[] = [];
  for (const part of parts) {
    if (!part) { values.push(null); continue; }
    if (!shape.test(part.digits)) return null;
    const plain = sign === '.' ? part.digits.replaceAll(',', '') : part.digits.replaceAll('.', '').replace(',', '.');
    const value = part.sign * Number(plain) * part.scale;
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) return null;
    values.push(Number(value.toPrecision(15)));
  }
  return { values, unit: [...units.values()][0] ?? { before: '', after: '' } };
}
