import { atOnce, type Steps } from './steps';
import { cellMinute, cellMoment, type DayOrder, keyOf, momentsIn, numberText } from './cells';

export interface TableRow { cells: string[]; line: string }
export interface FoundTable { head: string[]; rows: TableRow[]; /** Days of the columns, for a table that has one column for each day. */ days?: (string | undefined)[] }

const SIGNS = ['\t', '|', ';', ','] as const;
/** Cuts a row, also where a quoted cell holds the sign itself. */
export function cut(line: string, sign: string): string[] {
  const row = sign === '|' ? line.trim().replace(/^\|/, '').replace(/\|$/, '') : line;
  if (!row.includes('"')) return row.split(sign).map((cell) => cell.trim());
  const cells: string[] = [];
  let [cell, quoted] = ['', false];
  for (let at = 0; at < row.length; at += 1) {
    const sort = row[at]!;
    if (sort === '"') {
      if (quoted && row[at + 1] === '"') { cell += '"'; at += 1; } else quoted = !quoted;
    } else if (sort === sign && !quoted) { cells.push(cell.trim()); cell = ''; } else cell += sort;
  }
  return [...cells, cell.trim()];
}

const filled = (cells: readonly string[]) => cells.filter(Boolean).length;
const isValue = (cell: string, order: DayOrder) => numberText(cell) !== undefined || cellMinute(cell) !== undefined || cellMoment(cell, order) !== undefined;
const RULE = /^[\s|:+-]+$/;

/** The names of columns are short, differ from each other and are no values. A row of days counts too: then each day is a column. */
function headOf(cells: string[], order: DayOrder, year?: number) {
  const named = cells.filter(Boolean);
  if (named.length < 2 || named.some((cell) => cell.length > 60) || new Set(named.map(keyOf)).size < named.length) return null;
  const days = cells.map((cell) => cell ? momentsIn(cell, order, year)[0]?.day : undefined);
  if (filled(days.map((day) => day ?? '')) >= 3) return { days };
  return named.some((cell) => isValue(cell, order)) ? null : {};
}

/** The tables of a text, known by their shape alone: a row of names, then rows cut by the same sign. */
export const tablesOf = (text: string, order: DayOrder, year?: number) => atOnce(tablesIn(text.split('\n'), order, year));
export function* tablesIn(lines: readonly string[], order: DayOrder, year?: number): Steps<FoundTable[]> {
  const tables: FoundTable[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    yield;
    for (const sign of SIGNS) {
      if (!lines[at]!.includes(sign)) continue;
      const head = cut(lines[at]!, sign);
      const strict = sign === ',' || sign === ';';
      const known = headOf(head, order, year);
      if (!known) continue;
      const fits = (line: string | undefined) => {
        if (line === undefined || !line.includes(sign)) return null;
        const cells = cut(line, sign);
        return (strict ? cells.length === head.length && filled(cells) > 0 : filled(cells) > 1) ? cells : null;
      };
      const rows: TableRow[] = [];
      let missed = 0;
      let end = at + 1;
      for (; end < lines.length && missed < 2; end += 1) {
        yield;
        const line = lines[end]!;
        if (sign === '|' && RULE.test(line)) continue;
        const cells = fits(line);
        if (cells) { rows.push({ cells, line }); missed = 0; } else missed += 1;
      }
      // Sentences have commas too, but not the same number of them line after line.
      if (rows.length < (strict ? Math.max(3, 8 - head.length) : 2)) continue;
      tables.push({ head, rows, ...known });
      at = end - missed - 1;
      break;
    }
  }
  return tables;
}
