import type { Field, RecordValue, StoredRecord } from '../types';

function median(values: number[]) {
  const middle = Math.floor(values.length / 2);
  if (values.length % 2) return values[middle]!;
  const left = values[middle - 1]!;
  const right = values[middle]!;
  const sum = left + right;
  return Number.isFinite(sum) ? sum / 2 : left / 2 + right / 2;
}

function observed(value: RecordValue | undefined): value is Exclude<RecordValue, null> {
  if (typeof value === 'number') return Number.isFinite(value);
  return value != null && (typeof value !== 'string' || value.trim() !== '');
}

/** Only compute distributions for the field under inspection. */
export function fieldCoverage(fields: Field[], records: StoredRecord[]) {
  return fields.map((field) => {
    let present = 0;
    for (const record of records) if (observed(record.data[field.key])) present++;
    return { field, present };
  });
}

function groupKey(field: Field, value: string | number | boolean) {
  if (typeof value !== 'string') return value;
  if (field.type === 'relation') return value.split(',').sort().join(',');
  if (field.type === 'text' || field.type === 'longtext') return value.trim().normalize('NFC').toLowerCase();
  return value;
}

interface Group {
  // Only schema choices and booleans have public chart labels.
  label?: string | boolean;
  rows: StoredRecord[];
}

/** Counts whole cells. Repeats include every row in a group, in source order. */
export function researchProfile(fields: Field[], records: StoredRecord[]) {
  return fields.map((field) => {
    const groups = new Map<string | number | boolean, Group>();
    const numbers: number[] = [];
    const missing: StoredRecord[] = [];
    const membership: [StoredRecord, Group][] = [];
    const categorical = field.type === 'choice' || field.type === 'boolean';
    for (const record of records) {
      const value = record.data[field.key];
      if (!observed(value)) {
        missing.push(record);
        continue;
      }
      const key = groupKey(field, value);
      let group = groups.get(key);
      if (!group) {
        const label = categorical && typeof value !== 'number' ? value : undefined;
        group = { label, rows: [] };
        groups.set(key, group);
      }
      group.rows.push(record);
      membership.push([record, group]);
      if (field.type === 'number' && typeof value === 'number') numbers.push(value);
    }
    numbers.sort((a, b) => a - b);
    const range = numbers.length ? {
      min: numbers[0]!, median: median(numbers), max: numbers[numbers.length - 1]!,
    } : undefined;
    const repeats = membership.filter(([, group]) => group.rows.length > 1).map(([record]) => record);
    const distribution = [...groups.values()]
      .filter((group) => categorical || (!range && group.rows.length > 1))
      .sort((a, b) => b.rows.length - a.rows.length);
    return {
      field, present: membership.length, distinct: groups.size, missing, repeats, range,
      categorical, distribution: categorical ? distribution : distribution.slice(0, 5),
    };
  });
}

export type FieldProfile = ReturnType<typeof researchProfile>[number];

export const RESEARCH_CHAT_LIMIT = 200;

/** Never widen to collection scope or silently sample. */
export function researchScope(rows: StoredRecord[]) {
  if (!rows.length || rows.length > RESEARCH_CHAT_LIMIT) return undefined;
  return { kind: 'records' as const, ids: rows.map((row) => row.id) };
}
