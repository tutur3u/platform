import type { SheetInputCell } from './core/formula.ts';
import { FORMULA_LIMITS } from './core/formula-policy.ts';
import { sheetCellKey } from './core/formula-references.ts';
import { formatAddress, parseAddress } from './core/grid.ts';
import { useEffect, useRef, useState } from 'react';
import { cellNote, resultNotes } from './cell-notes.ts';
import { cellNumber } from './cell-number.ts';
import { isFormulaSource, type SheetsWorksheet } from './workbook-model';
import type { SheetsCellDisplay, SheetsEvaluator } from './workbook-types';

type CellDisplays = ReadonlyMap<string, ReadonlyMap<string, SheetsCellDisplay>>;

const empty: CellDisplays = new Map();

async function calculateCellDisplays(
  sheets: readonly SheetsWorksheet[]
): Promise<CellDisplays> {
  if (
    !sheets.some((sheet) =>
      Object.entries(sheet.cells).some(
        ([address, source]) =>
          isFormulaSource(source) && !sheet.literals?.[address]
      )
    )
  ) {
    return empty;
  }
  if (sheets.length > FORMULA_LIMITS.sheets)
    throw new RangeError('Too many sheets to calculate');

  const input = sheets.map(({ name, cells, literals }) => ({
    name,
    cells: Object.entries(cells).flatMap<SheetInputCell>(
      ([address, source]) => {
        const cell = parseAddress(address);
        if (!cell) return [];
        const literal = literals?.[address] === true;
        return !literal && isFormulaSource(source)
          ? [{ ...cell, kind: 'formula', source }]
          : [
              {
                ...cell,
                kind: 'value',
                value: (literal ? null : cellNumber(source)) ?? source,
              },
            ];
      }
    ),
  }));

  const { calculateFormulas } = await import('./core/formula.ts');
  // First, because it also refuses a workbook whose formulas read too many cells together.
  const calculated = await calculateFormulas(input);
  const notes = resultNotes(sheets);
  const results = new Map<string, Map<string, SheetsCellDisplay>>();
  for (const result of calculated) {
    const sheet =
      results.get(result.sheet) ?? new Map<string, SheetsCellDisplay>();
    results.set(result.sheet, sheet);
    sheet.set(
      formatAddress(result),
      result.error
        ? { kind: 'error', text: result.error }
        : {
            kind: 'value',
            text:
              typeof result.value === 'boolean'
                ? String(result.value).toUpperCase()
                : String(result.value ?? ''),
            note: notes.get(
              sheetCellKey(result.sheet, result.row, result.column)
            ),
          }
    );
  }
  return results;
}

export function useSheetFormulas(
  sheets: readonly SheetsWorksheet[]
): SheetsEvaluator {
  const [display, setDisplay] = useState<{
    sheets: readonly SheetsWorksheet[];
    /** Missing when the formulas could not be calculated. */
    cells: CellDisplays | undefined;
  }>();
  const calculation = useRef(Promise.resolve());

  useEffect(() => {
    let current = true;
    // Univer calculates a whole snapshot. Serialize calculations and discard
    // superseded work so edits never publish an older sheet's results.
    calculation.current = calculation.current.then(async () => {
      if (!current) return;
      const cells = await calculateCellDisplays(sheets).catch(() => undefined);
      if (current) setDisplay({ sheets, cells });
    });
    return () => {
      current = false;
    };
  }, [sheets]);

  return ({ sheet, cell, source }) => {
    const plain = { kind: 'value', text: source } as const;
    if (display?.sheets !== sheets) return plain;
    const { cells } = display;
    if (!cells)
      return isFormulaSource(source)
        ? { ...plain, note: { is: 'notCalculated' } }
        : plain;
    const result = cells.get(sheet.name)?.get(formatAddress(cell));
    if (result) return result;
    // Without a formula nothing is counted, so nothing can be missing.
    return cells.size ? { ...plain, note: cellNote(source) } : plain;
  };
}
