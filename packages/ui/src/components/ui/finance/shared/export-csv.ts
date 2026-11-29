import { objectRowsToSafeCsv } from '@tuturuuu/utils/csv-safe';

/**
 * Serialize finance export rows to CSV. Text that a spreadsheet would run as a
 * formula is prefixed with an apostrophe; numeric values, including negative
 * amounts, stay numeric.
 */
export function financeRowsToCsv<T extends object>(rows: T[]): string {
  return objectRowsToSafeCsv(rows);
}
