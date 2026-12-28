import {
  createFormulaTokenizer,
  formulaReferenceCost,
} from './formula-policy.ts';
import { parseAddress } from './grid.ts';

/** The same key for every way to write the sheet's name. */
export function sheetCellKey(
  sheet: string,
  row: number,
  column: number
): string {
  return `${sheet.toUpperCase()}:${row}:${column}`;
}

function sheetPrefix(reference: string): string | null {
  const bang = reference.lastIndexOf('!');
  if (bang < 0) return null;
  const prefix = reference.slice(0, bang);
  if (prefix.startsWith("'") && prefix.endsWith("'") && prefix.length >= 2) {
    return prefix.slice(1, -1).replaceAll("''", "'");
  }
  return prefix;
}

/** Every cell that a formula names, its ranges included. Throws for a formula beyond the limits, before it lists any. */
export function referencedCellKeys(source: string, sheet: string): string[] {
  formulaReferenceCost(source);
  const token = createFormulaTokenizer();
  const keys: string[] = [];
  let offset = 1;
  while (offset < source.length) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) throw new Error('Validated formula did not tokenize');
    offset = token.lastIndex;
    const start = match[2];
    const end = match[3];
    if (!start) continue;
    const first = parseAddress(start);
    const last = end ? parseAddress(end) : first;
    if (!first || !last) continue;
    const target = sheetPrefix(match[0]) ?? sheet;
    const top = Math.min(first.row, last.row);
    const bottom = Math.max(first.row, last.row);
    const left = Math.min(first.column, last.column);
    const right = Math.max(first.column, last.column);
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) {
        keys.push(sheetCellKey(target, row, column));
      }
    }
  }
  return keys;
}
