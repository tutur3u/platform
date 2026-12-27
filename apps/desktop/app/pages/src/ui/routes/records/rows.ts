import type { RecordValue } from '../../types';
import type { Matches, Summary } from './calls';

/** Spellings with the requested accents first. Keep the engine's order within each group. */
export function found(records: Summary[], result: Matches): Summary[] {
  const ids = new Set(result.ids);
  const exact = new Set(result.exact);
  const first: Summary[] = [];
  const rest: Summary[] = [];
  for (const record of records) {
    if (ids.has(record.id)) (exact.has(record.id) ? first : rest).push(record);
  }
  return first.concat(rest);
}

export function shown(value: RecordValue | undefined, yes: string, no: string) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? yes : no;
  return String(value);
}
