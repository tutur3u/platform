import { matrixToSafeCsv } from '@tuturuuu/utils/csv-safe';

export const MIGRATION_SUMMARY_CSV_TYPE = 'text/csv';

export interface MigrationSummaryRow {
  module: string;
  status: string;
  externalTotal: number;
  internalTotal: number;
  existingTotal: number;
  newRecords: number;
  updates: number;
  duplicates: number;
  stage: string;
  error: string;
}

/**
 * Migration summary as CSV. Error messages come from external systems, so
 * formula-leading text is escaped; record counts stay numeric.
 */
export function migrationSummaryCsv(rows: readonly MigrationSummaryRow[]) {
  return matrixToSafeCsv(
    [
      [
        'Module',
        'Status',
        'External Total',
        'Internal Synced',
        'Existing Records',
        'New Records',
        'Updates',
        'Duplicates',
        'Current Stage',
        'Error',
      ],
      ...rows.map((row) => [
        row.module,
        row.status,
        row.externalTotal,
        row.internalTotal,
        row.existingTotal,
        row.newRecords,
        row.updates,
        row.duplicates,
        row.stage,
        row.error,
      ]),
    ],
    { newline: '\n' }
  );
}
