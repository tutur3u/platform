/** Written like a number in a formula, zeros at the end included. A longer one would not keep all its digits. */
const COUNTED = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,14})?$/;

/**
 * What formulas count for a cell, or null for a text. The cell keeps what was
 * typed, and `sourceToFileValue` still decides what a saved file gets.
 */
export function cellNumber(source: string): number | null {
  // Without the minus of "-0".
  return COUNTED.test(source) ? Number(source) || 0 : null;
}
