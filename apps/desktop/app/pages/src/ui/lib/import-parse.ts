/** Rows read from a pasted or chosen file: column names and one object per row. */
export interface ParsedTable {
  columns: string[];
  rows: Record<string, string>[];
  /** Rows after the first `MAX_ROWS`, which are not read. */
  over?: number;
}

export const MAX_ROWS = 20_000;

/** RFC 4180 CSV: quoted fields with doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(input: string): ParsedTable {
  const text = input.replace(/^﻿/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      table.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    table.push(row);
  }
  const nonEmpty = table.filter((cells) => cells.some((value) => value.trim() !== ''));
  const [header = [], ...all] = nonEmpty;
  const body = all.slice(0, MAX_ROWS);
  // A row can hold more values than there are column names. They get a column too, so none goes missing unseen.
  const width = body.reduce((most, cells) => Math.max(most, cells.findLastIndex((value) => value.trim() !== '') + 1), header.length);
  const columns = uniqueColumns(Array.from({ length: width }, (_, index) => (header[index] ?? '').trim()));
  // A spreadsheet's formula guard, added by Lumen's own CSV export, is removed again.
  const unguard = (value: string) => (/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value);
  return {
    columns,
    rows: body.map((cells) => Object.fromEntries(columns.map((column, i) => [column, unguard(cells[i] ?? '')]))),
    ...(all.length > MAX_ROWS && { over: all.length - MAX_ROWS }),
  };
}

/** A JSON array of objects, or an object with a `records` array (Lumen's own export). */
export function parseJsonRows(input: string): ParsedTable {
  const value = JSON.parse(input) as unknown;
  const list = Array.isArray(value) ? value : (value as { records?: unknown })?.records;
  if (!Array.isArray(list)) throw new Error('not_rows');
  const items = list.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item));
  const rows = items
    .slice(0, MAX_ROWS)
    .map((item) =>
      Object.fromEntries(
        Object.entries(item).map(([key, raw]) => [key, raw === null || raw === undefined ? '' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw)])
      )
    );
  const columns: string[] = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  return { columns, rows, ...(items.length > MAX_ROWS && { over: items.length - MAX_ROWS }) };
}

export function parseImport(input: string, fileName = ''): ParsedTable {
  const trimmed = input.trimStart();
  return fileName.toLowerCase().endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')
    ? parseJsonRows(input)
    : parseCsv(input);
}

function uniqueColumns(names: string[]) {
  const seen = new Map<string, number>();
  return names.map((name, index) => {
    const base = name || `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base} (${count + 1})` : base;
  });
}
