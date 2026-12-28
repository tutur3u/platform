import { type CellDoubt, cellDoubt, cellNumber } from './cell-number.ts';
import { referencedCellKeys, sheetCellKey } from './core/formula-references.ts';
import { parseAddress } from './core/grid.ts';
import { isFormulaSource, type SheetsWorksheet } from './workbook-model.ts';

/** What a person should know about a cell besides what it shows. */
export type SheetsCellNote =
  | { readonly is: 'notCounted' | 'notCalculated' }
  | { readonly is: 'point'; readonly value: string; readonly whole: string }
  /** How many cells below a result formulas read differently from the person. */
  | {
      readonly is: 'result';
      readonly notCounted: number;
      readonly point: number;
    };

/** For a cell that is no formula. */
export function cellNote(source: string): SheetsCellNote | undefined {
  const doubt = cellDoubt(source);
  if (doubt !== 'point') return doubt && { is: doubt };
  return {
    is: 'point',
    value: String(cellNumber(source)),
    whole: source.replace('.', ''),
  };
}

/** The notes of all results, also of those that such a cell reaches through another formula. By `sheetCellKey`. */
export function resultNotes(
  sheets: readonly Pick<SheetsWorksheet, 'name' | 'cells' | 'literals'>[]
): ReadonlyMap<string, SheetsCellNote> {
  const doubts = new Map<string, CellDoubt>();
  const formulas = new Map<string, { sheet: string; source: string }>();
  for (const { name, cells, literals } of sheets)
    for (const [address, source] of Object.entries(cells)) {
      const cell = parseAddress(address);
      if (!cell || literals?.[address]) continue;
      const key = sheetCellKey(name, cell.row, cell.column);
      const doubt = cellDoubt(source);
      if (isFormulaSource(source)) formulas.set(key, { sheet: name, source });
      else if (doubt) doubts.set(key, doubt);
    }
  const notes = new Map<string, SheetsCellNote>();
  if (!doubts.size) return notes;

  const reads = new Map<string, string[]>();
  for (const [key, { sheet, source }] of formulas)
    reads.set(
      key,
      referencedCellKeys(source, sheet).filter(
        (one) => doubts.has(one) || formulas.has(one)
      )
    );
  for (const key of formulas.keys()) {
    const count = { notCounted: 0, point: 0 };
    const seen = new Set([key]);
    // A set also gives what is added to it during the loop, so this follows formulas to their end.
    for (const one of seen) {
      const doubt = doubts.get(one);
      if (doubt) count[doubt] += 1;
      for (const next of reads.get(one) ?? []) seen.add(next);
    }
    if (count.notCounted || count.point)
      notes.set(key, { is: 'result', ...count });
  }
  return notes;
}
