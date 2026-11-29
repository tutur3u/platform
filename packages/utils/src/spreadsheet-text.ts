// Formula-injection guard for text written into spreadsheet cells (OWASP CSV
// injection), using the trigger in ./csv-safe. A formula-looking string cell
// becomes a live formula when the file is re-saved as CSV or the cell is
// edited, so =HYPERLINK(...) could run. Callers must still write the result
// as an explicit STRING cell.
import { isSpreadsheetFormula } from './csv-safe';

// C0 controls other than TAB, LF and CR are not valid XML 1.0 characters.
const INVALID_XML_CONTROLS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/gu;

/** Text that can never be read as a spreadsheet formula. */
export function sanitizeSpreadsheetText(
  value: string | number | null | undefined
): string {
  const text = String(value ?? '').replace(INVALID_XML_CONTROLS, '');
  return isSpreadsheetFormula(text) ? `'${text}` : text;
}
