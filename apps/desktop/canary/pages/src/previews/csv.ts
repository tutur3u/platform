import { DAY, shapeText } from './table-shape';
import { TABLE_LIMITS, type TableSheet } from './table-types';

const MARKS = [',', ';', '\t', '|'] as const;

/** What stands between the values: the mark that splits most of the first lines into equally many. */
export function separatorOf(text: string): string {
  let best = { mark: ',', score: 0 };
  for (const mark of MARKS) {
    const counts: number[] = [];
    let [count, quoted] = [0, false];
    for (let index = 0; index < text.length && counts.length < 20; index += 1) {
      const char = text[index];
      if (char === '"') quoted = !quoted;
      else if (!quoted && char === mark) count += 1;
      else if (!quoted && char === '\n') { counts.push(count); count = 0; }
    }
    if (count) counts.push(count);
    const usual = counts[0] ?? 0;
    const score = usual ? counts.filter((item) => item === usual).length * 100 + Math.min(usual, 99) : 0;
    if (score > best.score) best = { mark, score };
  }
  return best.mark;
}

/** The text of a file that may come from an older program. A byte order mark says how it is written; otherwise it is UTF-8, or Latin. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('latin1').decode(bytes); }
}

/**
 * A CSV file as a table. Rows past the limit are counted and not kept. `cut`: the text ends somewhere in a row, so its last
 * one is left out.
 */
export function csvTable(source: string, { cut = false, limits = TABLE_LIMITS }: { cut?: boolean; limits?: { rows: number; columns: number; cells: number; cell: number; letters: number } } = {}): TableSheet {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const mark = separatorOf(text.slice(0, 64_000));
  const rows: string[][] = [];
  const at: number[] = [];
  const long: [number, number][] = [];
  let [row, line, total, letters, cells, widest] = [[] as string[], 0, 0, 0, 0, 0];
  let position = 0;
  const end = () => {
    line += 1;
    if (row.some((value) => value.trim())) {
      total += 1;
      widest = Math.max(widest, row.findLastIndex((value) => value.trim()) + 1);
      const kept = row.slice(0, limits.columns).map((value) => value.length > limits.cell ? `${value.slice(0, limits.cell)}…` : value);
      const size = kept.reduce((sum, value) => sum + value.length, 0);
      // One more than the rows, for the names.
      if (rows.length <= limits.rows && cells + kept.length <= limits.cells && letters + size <= limits.letters && rows.length === total - 1) {
        rows.push(kept); at.push(line);
        for (const column of kept.keys()) if (row[column]!.length > limits.cell) long.push([line, column]);
        cells += kept.length; letters += size;
      }
    }
    row = [];
  };
  while (position <= text.length) {
    let value = '';
    // A quote opens a value only at its beginning.
    if (text[position] === '"') {
      position += 1;
      for (;;) {
        const next = text.indexOf('"', position);
        if (next < 0) { value += text.slice(position); position = text.length; break; }
        value += text.slice(position, next);
        position = next + 1;
        if (text[position] !== '"') break;
        value += '"';
        position += 1;
      }
    }
    let stop = position;
    while (stop < text.length && text[stop] !== mark && text[stop] !== '\n' && text[stop] !== '\r') stop += 1;
    value += text.slice(position, stop);
    // The guard Lumen's own export puts before a formula goes again.
    row.push(/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value);
    if (stop >= text.length) { if (!cut || !line) end(); break; }
    position = stop + 1;
    if (text[stop] === mark) continue;
    if (text[stop] === '\r' && text[position] === '\n') position += 1;
    end();
    if (position >= text.length) break;
  }
  // Names are words. A first row with a number or a day in it is a row like the others.
  const named = rows.length > 0 && !rows[0]!.some((value) => DAY.test(value.trim()) || /^[-+]?\d+(?:[.,]\d+)*$/.test(value.trim()));
  const header = named ? rows.shift()! : [];
  if (named) at.shift();
  const width = Math.min(widest, limits.columns);
  // Every row gets as many cells as the widest one, so one long row makes all of them count.
  rows.length = at.length = Math.min(rows.length, Math.floor(limits.cells / Math.max(1, width)));
  return shapeText('', header.slice(0, width), rows.map((cellsOf) => cellsOf.slice(0, width)), at, { above: [], total: total - Number(named), moreColumns: widest - width, ...(long.length ? { cut: long } : {}) }, mark === ';');
}
