import type { InstrumentRateTable } from './types';

type Dated = Pick<
  InstrumentRateTable,
  'effective_from' | 'effective_to' | 'status'
>;

export type RateTableState = 'draft' | 'ended' | 'inForce' | 'later';

/**
 * Where a saved table stands on a day. Saving a later table closes the one
 * before it ahead of time, so only the dates say which of them applies.
 */
export function rateTableState(table: Dated, on: string): RateTableState {
  if (table.status === 'draft') return 'draft';
  if (table.effective_from > on) return 'later';
  return table.effective_to !== null && table.effective_to < on
    ? 'ended'
    : 'inForce';
}

/** The table in force on a day, else the last one that was. */
export function tableInForce<T extends Dated>(
  tables: T[],
  on: string
): T | null {
  const newestFirst = [...tables].sort((a, b) =>
    b.effective_from.localeCompare(a.effective_from)
  );
  const first = (state: RateTableState) =>
    newestFirst.find((table) => rateTableState(table, on) === state);
  return first('inForce') ?? first('ended') ?? null;
}
