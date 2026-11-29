import { jsonToCSV } from 'react-papaparse';

// Spreadsheet apps evaluate a cell that starts with one of these characters as
// a formula. Papaparse's boolean `escapeFormulae` pattern only matches
// single-line text, so a leading-character pattern also covers values that
// continue onto further lines.
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/**
 * Serialize finance export rows to CSV. Text that a spreadsheet would run as a
 * formula is prefixed with an apostrophe; numeric values, including negative
 * amounts, stay numeric.
 */
export function financeRowsToCsv<T>(rows: T[]): string {
  return jsonToCSV(rows, { escapeFormulae: FORMULA_TRIGGER });
}
