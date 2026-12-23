import { arrived, convertRecord } from '../../domain/convert-record';
import { type Field, LIMITS, type RecordData } from '../../domain/fields';
import type { ParsedTable } from './import-parse';

type Row = ParsedTable['rows'][number];

/** Values of one field that do not arrive as they are in the file. */
export interface ImportLoss {
  field: Field;
  /** Left empty, read as something else, or shortened. */
  kind: 'empty' | 'changed' | 'cut';
  count: number;
  /** The first of them, and what it becomes. */
  value: string;
  result: string;
}

export interface ImportPlan {
  items: { row: Row; data: RecordData }[];
  /** Rows without a value for the first field, which a record needs. */
  skipped: number;
  losses: ImportLoss[];
  /** Columns that hold values but are matched to no field. */
  unused: string[];
}

/** What an import would add, and everything in the file that it would not take as it is. */
export function planImport(table: ParsedTable, fields: Field[], mapping: Record<string, string | null>): ImportPlan {
  const columns: Field[] = table.columns.map((column) => ({ key: column, label: column, type: 'longtext' }));
  const title = fields[0];
  const items = table.rows
    .map((row) => ({ row, data: convertRecord(row, columns, fields, mapping, { relationText: true }) }))
    .filter(({ data }) => !title || title.type === 'boolean' || (data[title.key] !== null && data[title.key] !== ''));
  const losses = new Map<string, ImportLoss>();
  for (const field of fields) {
    const column = mapping[field.key];
    // The server matches the titles of linked records, and says how many it did not find.
    if (!column || field.type === 'relation') continue;
    for (const { row, data } of items) {
      const value = row[column]?.trim();
      const result = data[field.key] ?? null;
      if (!value || arrived(value, field, result)) continue;
      const kind = field.type === 'text' || field.type === 'longtext' ? 'cut' : field.type === 'number' && result !== null ? 'changed' : 'empty';
      const key = `${kind} ${field.key}`;
      const loss = losses.get(key);
      if (loss) loss.count += 1;
      else losses.set(key, { field, kind, count: 1, value, result: String(result ?? '') });
    }
  }
  const used = new Set(fields.map((field) => mapping[field.key]));
  return {
    items,
    skipped: table.rows.length - items.length,
    losses: [...losses.values()],
    unused: table.columns.filter((column) => !used.has(column) && table.rows.some((row) => row[column]?.trim())),
  };
}

/** The longest text a field keeps. */
export const longest = (field: Field) => LIMITS[field.type as 'text' | 'longtext'];

/** The table without the rows that were already added, so trying again adds none of them twice. */
export function withoutAdded(table: ParsedTable, added: ReadonlySet<Row>): ParsedTable {
  return { ...table, rows: table.rows.filter((row) => !added.has(row)) };
}
