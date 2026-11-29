'use client';

import type { SheetInputCell } from '@tuturuuu/office-sheets-core/formula';
import { FORMULA_LIMITS } from '@tuturuuu/office-sheets-core/formula-policy';
import { formatAddress, parseAddress } from '@tuturuuu/office-sheets-core/grid';
import { useEffect, useRef, useState } from 'react';
import { sourceToFileValue } from './sheets-file-model';
import { isFormulaSource, type SheetsWorksheet } from './workbook-model';
import type { SheetsCellDisplay, SheetsEvaluator } from './workbook-types';

type CellDisplays = ReadonlyMap<string, ReadonlyMap<string, SheetsCellDisplay>>;

const empty: CellDisplays = new Map();

async function calculateCellDisplays(
  sheets: readonly SheetsWorksheet[]
): Promise<CellDisplays> {
  if (
    sheets.length > FORMULA_LIMITS.sheets ||
    !sheets.some((sheet) =>
      Object.entries(sheet.cells).some(
        ([address, source]) =>
          isFormulaSource(source) && !sheet.literals?.[address]
      )
    )
  ) {
    return empty;
  }

  const input = sheets.map(({ name, cells, literals }) => ({
    name,
    cells: Object.entries(cells).flatMap<SheetInputCell>(
      ([address, source]) => {
        const cell = parseAddress(address);
        if (!cell) return [];
        const value = sourceToFileValue(source, literals?.[address] === true);
        if (value.kind === 'formula') {
          return [{ ...cell, kind: 'formula', source: value.formula }];
        }
        return [
          {
            ...cell,
            kind: 'value',
            value: value.kind === 'string' ? value.text : value.value,
          },
        ];
      }
    ),
  }));

  const { calculateFormulas } =
    await import('@tuturuuu/office-sheets-core/formula');
  const results = new Map<string, Map<string, SheetsCellDisplay>>();
  for (const result of await calculateFormulas(input)) {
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
    cells: CellDisplays;
  }>();
  const calculation = useRef(Promise.resolve());

  useEffect(() => {
    let current = true;
    // Univer calculates a whole snapshot. Serialize calculations and discard
    // superseded work so edits never publish an older sheet's results.
    calculation.current = calculation.current.then(async () => {
      if (!current) return;
      const cells = await calculateCellDisplays(sheets).catch(() => empty);
      if (current) setDisplay({ sheets, cells });
    });
    return () => {
      current = false;
    };
  }, [sheets]);

  return ({ sheet, cell, source }) =>
    (display?.sheets === sheets &&
      display.cells.get(sheet.name)?.get(formatAddress(cell))) || {
      kind: 'value',
      text: source,
    };
}
