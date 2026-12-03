import { ErrorType } from '@univerjs/engine-formula';
import type { FormulaResult } from './formula.ts';
import { createFormulaTokenizer } from './formula-policy.ts';
import { parseAddress } from './grid.ts';

const CIRCULAR_REFERENCE_ERROR = '#CIRC!' as const;

interface FormulaReader {
  readonly id: string;
  readonly sheet: string;
  readonly row: number;
  readonly column: number;
  readonly source: string;
}

interface CycleCell {
  readonly sheetId: string;
  readonly row: number;
  readonly column: number;
}

function sheetCellKey(sheet: string, row: number, column: number): string {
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

function formulaReadsAverage(source: string): boolean {
  const token = createFormulaTokenizer();
  let offset = 1;
  while (offset < source.length) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) return false;
    offset = token.lastIndex;
    if (/^[ \t]+$/.test(match[0])) continue;
    return match[1]?.toUpperCase() === 'AVERAGE';
  }
  return false;
}

function referencedCellKeys(source: string, sheet: string): string[] {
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

/**
 * Univer adds AVERAGE's range total through numeric coercion, so a `#CYCLE!`
 * input becomes `#VALUE!`. Restore `#CIRC!` when the formula's outer call is
 * AVERAGE and that result reads a circular cell, including through another
 * AVERAGE that had the same coercion.
 */
export function restoreAverageCircularErrors(
  formulas: readonly FormulaReader[],
  cycles: readonly CycleCell[],
  results: FormulaResult[]
): FormulaResult[] {
  const sheetById = new Map(formulas.map(({ id, sheet }) => [id, sheet]));
  const circular = new Set<string>();
  for (const cycle of cycles) {
    const sheet = sheetById.get(cycle.sheetId);
    if (!sheet) throw new Error('Univer reported an unknown circular cell');
    circular.add(sheetCellKey(sheet, cycle.row, cycle.column));
  }
  for (const result of results) {
    if (
      result.value === CIRCULAR_REFERENCE_ERROR ||
      result.value === ErrorType.CYCLE
    ) {
      circular.add(sheetCellKey(result.sheet, result.row, result.column));
    }
  }

  const readers = formulas.flatMap((formula) => {
    if (!formulaReadsAverage(formula.source)) return [];
    return [
      {
        key: sheetCellKey(formula.sheet, formula.row, formula.column),
        refs: referencedCellKeys(formula.source, formula.sheet),
      },
    ];
  });
  const valueErrors = new Set(
    results
      .filter((result) => result.value === ErrorType.VALUE)
      .map((result) => sheetCellKey(result.sheet, result.row, result.column))
  );
  const restored = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const reader of readers) {
      if (restored.has(reader.key) || !valueErrors.has(reader.key)) continue;
      if (!reader.refs.some((key) => circular.has(key))) continue;
      restored.add(reader.key);
      circular.add(reader.key);
      grew = true;
    }
  }
  if (!restored.size) return results;

  return results.map((result) => {
    const key = sheetCellKey(result.sheet, result.row, result.column);
    if (!restored.has(key)) return result;
    return {
      ...result,
      value: CIRCULAR_REFERENCE_ERROR,
      error: CIRCULAR_REFERENCE_ERROR,
    };
  });
}
