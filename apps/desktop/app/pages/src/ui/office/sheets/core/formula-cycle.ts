import { ErrorType } from '@univerjs/engine-formula';
import type { FormulaResult } from './formula.ts';
import { createFormulaTokenizer } from './formula-policy.ts';
import { referencedCellKeys, sheetCellKey } from './formula-references.ts';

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
