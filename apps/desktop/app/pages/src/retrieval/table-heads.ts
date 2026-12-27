export interface Table { start: number; end: number; head: string }

/** Signs between the cells of a row. A comma in a sentence has a space after it, and one between two digits is part of a number. */
const BETWEEN = [/\t/, /\|/, /;(?!\s)/, /(?<!\d),(?!\s)|,(?![\d\s])/];
const cellsOf = (line: string, sign: RegExp) => line.replace(/"((?:[^"]|"")*)"/g, (_, cell: string) => cell.replace(/[\t|;,]/g, ' ')).split(sign);
/** Names of columns are words. A row with a number or a date in a cell of its own is data. */
const isHead = (cells: string[]) => cells.length > 1 && cells.every((cell) => /\p{L}/u.test(cell));

/** The tables in a text, known by their shape: a first row with only words, then rows cut by the same sign. */
export function tablesIn(text: string): Table[] {
  const tables: Table[] = [];
  let open: (Table & { sign: RegExp }) | undefined;
  let at = 0;
  for (const line of text.split('\n')) {
    const end = at + line.length;
    if (open && cellsOf(line, open.sign).length > 1) open.end = end;
    else {
      open = undefined;
      const row = line.trim().replace(/^\|/, '').replace(/\|$/, '');
      const sign = BETWEEN.find((item) => isHead(cellsOf(row, item)));
      if (sign) {
        open = { start: at, end, head: line, sign };
        tables.push(open);
      }
    }
    at = end + 1;
  }
  return tables.filter(({ start, end, head }) => end > start + head.length);
}
