import { XLSX } from '@tuturuuu/ui/xlsx';
import {
  escapeSpreadsheetMatrix,
  matrixToSafeCsv,
} from '@tuturuuu/utils/csv-safe';

export type FormResponseCell = string | number;

/** Keep numeric answers numeric; every other answer is exported as text. */
export function formResponseCell(value: unknown): FormResponseCell {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : String(value ?? '');
}

/**
 * Response table as CSV. Respondent-supplied text that a spreadsheet would run
 * as a formula is escaped.
 */
export function serializeFormResponsesCsv(
  rows: readonly (readonly FormResponseCell[])[]
) {
  return matrixToSafeCsv(rows, { newline: '\n', quoteAll: true });
}

/** Response table as XLSX bytes, strings written as escaped text cells. */
export function serializeFormResponsesWorkbook(
  rows: readonly (readonly FormResponseCell[])[]
): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows)),
    'Responses'
  );
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
}
