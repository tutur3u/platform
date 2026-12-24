import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSheetFormulas } from './use-sheet-formulas';
import { cellSource, type SheetsWorksheet } from './workbook-model';

function sheetOf(column: readonly string[]): SheetsWorksheet {
  return {
    id: 's1',
    name: 'Sheet 1',
    columnCount: 26,
    rowCount: 100,
    cells: Object.fromEntries(
      column.map((source, index) => [`A${index + 1}`, source])
    ),
  };
}

/** What each cell of column A shows once the formulas are calculated. */
async function shownIn(column: readonly string[]) {
  const sheet = sheetOf(column);
  const sheets = [sheet];
  const workbook = { sheets, activeSheetId: sheet.id };
  const { result } = renderHook(() => useSheetFormulas(sheets));
  const show = (row: number) => {
    const cell = { column: 0, row };
    const source = cellSource(sheet, cell);
    return result.current({ workbook, sheet, cell, source });
  };
  const formula = column.findIndex((source) => source.startsWith('='));
  await waitFor(() => expect(show(formula).text).not.toBe(column[formula]), {
    timeout: 20_000,
  });
  return column.map((_, row) => show(row));
}

describe('useSheetFormulas', () => {
  it.each([
    ['12.50', '3', '15.5', '12.5', '3'],
    ['10.00', '3', '13', '10', '3'],
    ['1.0', '3', '4', '3', '1'],
  ])('counts %s with %s', async (first, second, sum, max, min) => {
    const shown = await shownIn([
      first,
      second,
      '=SUM(A1:A2)',
      '=MAX(A1:A2)',
      '=MIN(A1:A2)',
      '=COUNT(A1:A2)',
    ]);
    expect(shown.map(({ text }) => text)).toEqual([
      first,
      second,
      sum,
      max,
      min,
      '2',
    ]);
  });
});
