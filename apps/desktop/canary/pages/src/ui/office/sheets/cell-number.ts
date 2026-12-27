/** Written like a number in a formula, zeros at the end included. A longer one would not keep all its digits. */
const COUNTED = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,14})?$/;
/** Three digits after the point are also how a thousand is written in Vietnamese. */
const THOUSAND = /^-?[1-9]\d{0,2}\.\d{3}$/;
/** An amount to a person's eye. A zero in front, as in a phone number or a code, makes it none. */
const LOOKS_LIKE_ONE =
  /^[+-]?[$€₫]?\s?(?!0\d)(?:\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d*)?|[.,]\d+)\s?[%$€₫đ]?$/;

/** What formulas count for a cell, or null for a text. The cell itself keeps what was typed. */
export function cellNumber(source: string): number | null {
  // Without the minus of "-0".
  return COUNTED.test(source) ? Number(source) || 0 : null;
}

/** Why formulas may count something else than the person reads in this cell. */
export type CellDoubt = 'notCounted' | 'point';

export function cellDoubt(source: string): CellDoubt | undefined {
  if (THOUSAND.test(source)) return 'point';
  if (cellNumber(source) !== null) return undefined;
  return LOOKS_LIKE_ONE.test(source.trim()) ? 'notCounted' : undefined;
}
