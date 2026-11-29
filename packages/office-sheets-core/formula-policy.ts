import { parseAddress } from './grid.ts';

export const FORMULA_LIMITS = Object.freeze({
  sheets: 8,
  rows: 1024,
  columns: 64,
  cells: 4096,
  formulas: 256,
  formulaLength: 512,
  textLength: 4096,
  rangeCells: 4096,
  referencedCells: 65536,
} as const);

export const FORMULA_FUNCTIONS = Object.freeze([
  'ABS',
  'AND',
  'AVERAGE',
  'COUNT',
  'COUNTA',
  'IF',
  'IFERROR',
  'MAX',
  'MIN',
  'NOT',
  'OR',
  'ROUND',
  'SUM',
]);

const functions = new Set<string>(FORMULA_FUNCTIONS);

export function createFormulaTokenizer(): RegExp {
  return /[ \t]+|"(?:[^"\r\n]|"")*"|([A-Z][A-Z0-9]*)[ \t]*(?=\()|(?:(?:[A-Z_][A-Z0-9_.]*|'[A-Z_][A-Z0-9_. ]{0,30}')!)?(\$?[A-Z]{1,3}\$?[1-9][0-9]*)(?::(\$?[A-Z]{1,3}\$?[1-9][0-9]*))?(?![A-Z0-9_.])|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:E[+-]?[0-9]+)?|(?:TRUE|FALSE)(?![A-Z0-9_.])|[()+*/^%,=<>-]/iy;
}

/**
 * Restrict what reaches the engine. Univer owns parsing and evaluation.
 * In particular there is no syntax for external books, named expressions,
 * dynamic references, whole-column ranges, or non-allowlisted function calls.
 */
export function formulaReferenceCost(source: string): number {
  if (
    !source.startsWith('=') ||
    source.length > FORMULA_LIMITS.formulaLength ||
    !source.slice(1).trim()
  ) {
    throw new RangeError('Expected a bounded formula beginning with =');
  }

  const token = createFormulaTokenizer();
  let offset = 1;
  let cost = 0;
  while (offset < source.length) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) throw new RangeError('Unsupported formula syntax');
    offset = token.lastIndex;

    const [, functionName, start, end] = match;
    if (functionName && !functions.has(functionName.toUpperCase())) {
      throw new RangeError('Unsupported formula function');
    }
    if (!start) continue;
    const first = parseAddress(start);
    const last = end ? parseAddress(end) : first;
    if (
      !first ||
      !last ||
      Math.max(first.row, last.row) >= FORMULA_LIMITS.rows ||
      Math.max(first.column, last.column) >= FORMULA_LIMITS.columns
    ) {
      throw new RangeError('Formula reference exceeds sheet bounds');
    }
    const area =
      (Math.abs(first.row - last.row) + 1) *
      (Math.abs(first.column - last.column) + 1);
    if (area > FORMULA_LIMITS.rangeCells) {
      throw new RangeError('Formula range exceeds cell limit');
    }
    cost += area;
  }
  return cost;
}
