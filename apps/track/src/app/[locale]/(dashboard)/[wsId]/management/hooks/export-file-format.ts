import { XLSX } from '@tuturuuu/ui/xlsx';
import {
  escapeSpreadsheetMatrix,
  matrixToSafeCsv,
} from '@tuturuuu/utils/csv-safe';

export interface ExportDataRow {
  user: string;
  period: string;
  periodType: string;
  sessionCount: number;
  /** Period-specific duration (properly split for overnight sessions) */
  periodDuration: string;
  periodDurationSeconds: number;
  /** Total duration across all sessions (for reference) */
  totalDuration: string;
  totalDurationSeconds: number;
  averageDuration: string;
  status: string;
  firstStartTime: string;
  lastEndTime: string;
  sessionTitles: string;
}

export const TIME_TRACKING_EXPORT_HEADERS = [
  'User',
  'Period',
  'Period Type',
  'Session Count',
  'Period Duration',
  'Period Duration (Seconds)',
  'Total Duration',
  'Total Duration (Seconds)',
  'Average Duration',
  'Status',
  'First Start Time',
  'Last End Time',
  'Session Titles',
];

const COLUMN_WIDTHS = [20, 15, 12, 12, 15, 20, 15, 18, 15, 10, 20, 20, 30];

const HEADER_STYLE = {
  font: { bold: true, color: { rgb: '000000' } },
  fill: { fgColor: { rgb: 'E0E0E0' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: {
    top: { style: 'thin', color: { rgb: '000000' } },
    bottom: { style: 'thin', color: { rgb: '000000' } },
    left: { style: 'thin', color: { rgb: '000000' } },
    right: { style: 'thin', color: { rgb: '000000' } },
  },
};

function exportTable(rows: readonly ExportDataRow[]) {
  return [
    TIME_TRACKING_EXPORT_HEADERS,
    ...rows.map((row) => [
      row.user,
      row.period,
      row.periodType,
      row.sessionCount,
      row.periodDuration,
      row.periodDurationSeconds,
      row.totalDuration,
      row.totalDurationSeconds,
      row.averageDuration,
      row.status,
      row.firstStartTime,
      row.lastEndTime,
      row.sessionTitles,
    ]),
  ];
}

/**
 * Session rows as CSV. User names and session titles a spreadsheet would run
 * as a formula are escaped; second counts stay numeric.
 */
export function serializeTimeTrackingCsv(rows: readonly ExportDataRow[]) {
  return matrixToSafeCsv(exportTable(rows), { newline: '\n' });
}

/** Session rows as XLSX bytes, strings written as escaped text cells. */
export function serializeTimeTrackingWorkbook(
  rows: readonly ExportDataRow[]
): ArrayBuffer {
  const worksheet = XLSX.utils.aoa_to_sheet(
    escapeSpreadsheetMatrix(exportTable(rows))
  );
  worksheet['!cols'] = COLUMN_WIDTHS.map((wch) => ({ wch }));

  for (let i = 0; i < TIME_TRACKING_EXPORT_HEADERS.length; i++) {
    const cell = worksheet[XLSX.utils.encode_cell({ r: 0, c: i })];
    if (cell) cell.s = HEADER_STYLE;
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Time Tracking Sessions');
  return XLSX.write(workbook, {
    type: 'array',
    bookType: 'xlsx',
    compression: true,
  });
}
