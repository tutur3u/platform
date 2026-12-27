import { plainWords } from '../../../domain/plain-text';
import { numberColumn, type Unit } from './numbers';
import { dayOrder, readWhen, type When } from './when';

export interface Series { name: string; unit: Unit; values: (number | null)[]; column: number }
export interface ChartTable {
  labels: string[];
  /** Set when every row is named by a date, so the rows can stand in the order of time. */
  days: When[] | null;
  /** What the rows are, such as "Month". */
  over: string;
  series: Series[];
  /** The name of a last row that adds up the others, which is left out of a chart. */
  total?: string;
}

const MAX_ROWS = 2_000;
const MAX_COLUMNS = 24;
const TOTAL = /^(?:grand total|total|sum|tổng cộng|tổng|cộng)$/i;

/** The cells of one table row. A `\|` is part of its cell. */
export function cells(line: string) {
  const row = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

/** The numbers of a Markdown table, `undefined` for a table without any, or null when the lines are no table. */
export function chartTable(lines: string[]): ChartTable | null | undefined {
  const rule = lines[1]?.trim() ?? '';
  if (!/^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(rule)) return null;
  const head = cells(lines[0]!);
  if (cells(rule).length !== head.length) return null;
  if (head.length < 2 || head.length > MAX_COLUMNS || lines.length < 4 || lines.length > MAX_ROWS + 2) return undefined;
  const rows = lines.slice(2).map((line) => { const row = cells(line); return head.map((_, at) => plainWords(row[at] ?? '')); });
  const name = rows.at(-1)!.find(Boolean) ?? '';
  const total = rows.length > 2 && TOTAL.test(name) ? name : undefined;
  if (total) rows.pop();
  const words = rows.flat();
  const vietnamese = dayOrder([...head, ...words]) === 'day-first' && [...head, ...words].some((text) => /[ăđơư]|[\u1EA0-\u1EF9]/i.test(text));
  const columns = head.map((_, at) => rows.map((row) => row[at]!));
  const isYears = (column: string[]) => column.every((cell) => /^(?:1[5-9]|20|21)\d{2}$/.test(cell));
  const numbers = columns.map((column) => isYears(column) ? null : numberColumn(column, vietnamese));
  // The rows are named by the first column that is no number. When all are numbers, the first one names them.
  let named = numbers.findIndex((column, at) => !column && columns[at]!.some(Boolean));
  if (named < 0) named = 0;
  const series = numbers.flatMap((column, at) => column && at !== named
    ? [{ name: plainWords(head[at]!) || String(at + 1), unit: column.unit, values: column.values, column: at }] : []);
  if (!series.length) return undefined;
  const labels = columns[named]!;
  const order = dayOrder(labels);
  const days = labels.map((label) => { const when = readWhen(label, order); return when && when.text.trim() === label.trim() ? when : null; });
  return { labels, days: days.every((day) => day !== null) ? days : null, over: plainWords(head[named]!), series, ...(total && { total }) };
}
