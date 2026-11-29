import { XLSX } from '@tuturuuu/ui/xlsx';
import {
  escapeSpreadsheetRows,
  objectRowsToSafeCsv,
} from '@tuturuuu/utils/csv-safe';

export const CSV_MIME_TYPE = 'text/csv;charset=utf-8;';
export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * CSV file of object rows, header taken from the first row. Text a
 * spreadsheet would run as a formula is escaped; numbers stay numeric.
 */
export function rowsToCsvBlob(rows: readonly object[]) {
  return new Blob([objectRowsToSafeCsv(rows)], { type: CSV_MIME_TYPE });
}

/**
 * One-sheet workbook of object rows. Strings are written as text cells, and
 * formula-leading text is escaped so editing or re-saving it as CSV cannot
 * turn it into a formula.
 */
export function rowsToWorkbook(rows: readonly object[], sheetName: string) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(escapeSpreadsheetRows(rows)),
    sheetName
  );
  return workbook;
}

export function rowsToXlsxBlob(rows: readonly object[], sheetName: string) {
  const buffer = XLSX.write(rowsToWorkbook(rows, sheetName), {
    bookType: 'xlsx',
    type: 'array',
  });
  return new Blob([buffer], { type: XLSX_MIME_TYPE });
}
