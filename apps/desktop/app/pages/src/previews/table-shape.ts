import { numberColumn } from '../ui/lib/entry/numbers';
import type { NumberLook, TableCell, TableColumn, TableSheet } from './table-types';

export const DAY = /^\d{4}-(?:0\d|1[0-2])-(?:[0-2]\d|3[01])(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})((?: \d{2}:\d{2}(?::\d{2})?)?)$/;
const two = (text: string) => text.padStart(2, '0');

/**
 * Days written as 23/12/2026 or 12/23/2026, as one fixed form. Only when some day in the column is past the twelfth, because
 * nothing else tells which of the two it is.
 */
function days(cells: readonly string[]): string[] | undefined {
  const parts: (RegExpExecArray | null)[] = [];
  let [first, second] = [0, 0];
  for (const cell of cells) {
    if (!cell) { parts.push(null); continue; }
    const found = SLASHED.exec(cell);
    if (!found) return undefined;
    first = Math.max(first, Number(found[1]));
    second = Math.max(second, Number(found[2]));
    parts.push(found);
  }
  if ((first > 12) === (second > 12) || first > 31 || second > 31) return undefined;
  const [day, month] = first > 12 ? [1, 2] : [2, 1];
  return parts.map((found) => found ? `${found[3]}-${two(found[month]!)}-${two(found[day]!)}${found[4]}` : '');
}

/** How many decimals a number was written with. Three can be thousands, so then the value decides. */
function decimals(cell: string, value: number) {
  const written = /[.,](\d+)\D*$/.exec(cell)?.[1]?.length ?? 0;
  return written !== 3 ? Math.min(written, 6) : Number.isInteger(value) ? 0 : 3;
}

/** A column of written numbers, or nothing when they are names of things, such as 00125 or a phone number. */
function numbers(cells: readonly string[], comma: boolean): { values: (number | null)[]; look: NumberLook } | undefined {
  if (cells.some((cell) => /^[-+]?0\d/.test(cell) || /^\+\d/.test(cell))) return undefined;
  const found = numberColumn(cells as string[], comma);
  if (!found) return undefined;
  const { values, unit } = found;
  // "1.2 tr" is a million times larger than its digits. It stays as it is written.
  if (!unit.before && !unit.after && cells.some((cell, index) => values[index] !== null && /\p{L}/u.test(cell))) return undefined;
  let digits = 0;
  const lengths = new Set<number>();
  let [whole, separated, count, round] = [true, false, 0, true];
  for (const [index, value] of values.entries()) {
    if (value === null) continue;
    count += 1;
    digits = Math.max(digits, decimals(cells[index]!, value));
    whole &&= Number.isInteger(value);
    separated ||= /\d[.,'’\s]\d{3}(?!\d)/.test(cells[index]!) && Number.isInteger(value);
    round &&= value % 100 === 0;
    lengths.add(String(Math.trunc(Math.abs(value))).length);
  }
  // Years, codes and numbers of orders are all equally long, and are read without separators.
  // Prices such as 100000 and 250000 can be so, too, but all of them end in two zeros.
  const prices = round && Math.min(...lengths) > 4;
  const codes = whole && !separated && !prices && !unit.before && !unit.after && ((lengths.size === 1 && !lengths.has(1) && !lengths.has(2) && !lengths.has(3) && count > 1) || Math.max(...lengths) > 11);
  return { values, look: { ...unit, digits, grouped: !codes } };
}

/** The same shape for every table of texts: what each column holds, and its numbers as numbers. */
export function shapeText(name: string, header: readonly string[], rows: string[][], at: number[], more: Pick<TableSheet, 'above' | 'total' | 'moreColumns' | 'cut'>, comma = false): TableSheet {
  const width = rows.reduce((most, row) => Math.max(most, row.length), header.length);
  const looks: NumberLook[] = [];
  const cells: TableCell[][] = rows.map(() => new Array<TableCell>(width).fill(''));
  const columns: TableColumn[] = [];
  for (let column = 0; column < width; column += 1) {
    const texts = rows.map((row) => (row[column] ?? '').trim());
    let kind: TableColumn['kind'] = 'text';
    const filled = texts.some(Boolean);
    const dated = filled && texts.every((text) => !text || DAY.test(text)) ? texts : filled ? days(texts) : undefined;
    const counted = dated || !filled ? undefined : numbers(texts, comma);
    if (dated) kind = 'date';
    if (counted) { kind = 'number'; looks.push(counted.look); }
    for (const [index, text] of (dated ?? texts).entries()) {
      const value = counted?.values[index] ?? null;
      cells[index]![column] = value === null ? text : [value, looks.length - 1];
    }
    columns.push({ name: (header[column] ?? '').trim(), kind });
  }
  return { name, columns, rows: cells, at, looks, ...more };
}
