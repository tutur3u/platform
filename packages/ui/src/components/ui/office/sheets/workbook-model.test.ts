import { columnRange } from '@tuturuuu/office-sheets-core/grid';
import { describe, expect, it } from 'vitest';
import {
  referenceSelection,
  selectionReference,
  stepSelection,
} from './sheet-reference';
import {
  activeWorksheet,
  addWorksheet,
  cellSource,
  clearRange,
  createWorksheet,
  type SheetsWorkbook,
  setActiveWorksheet,
  setCellSource,
} from './workbook-model';

const bounds = { columnCount: 4, rowCount: 10 };
const book = (): SheetsWorkbook => ({
  sheets: [createWorksheet('s1', 'Sheet 1', bounds)],
  activeSheetId: 's1',
});

describe('workbook model', () => {
  it('stores formulas as raw source and removes cleared cells', () => {
    const b3 = { column: 1, row: 2 };
    const withFormula = setCellSource(book(), 's1', b3, '=SUM(A1:A4)');
    const sheet = activeWorksheet(withFormula);
    expect(sheet.cells).toEqual({ B3: '=SUM(A1:A4)' });
    expect(cellSource(sheet, b3)).toBe('=SUM(A1:A4)');
    const emptied = setCellSource(withFormula, 's1', b3, '');
    expect(activeWorksheet(emptied).cells).toEqual({});
  });

  it('ignores writes outside the bounded axes and no-op writes', () => {
    const start = book();
    expect(setCellSource(start, 's1', { column: 4, row: 0 }, 'x')).toBe(start);
    expect(setCellSource(start, 's1', { column: 0, row: 10 }, 'x')).toBe(start);
    expect(setCellSource(start, 's1', { column: 0, row: 0 }, '')).toBe(start);
  });

  it('clears only stored cells inside a range', () => {
    let next = setCellSource(book(), 's1', { column: 0, row: 0 }, '1');
    next = setCellSource(next, 's1', { column: 0, row: 9 }, '2');
    next = setCellSource(next, 's1', { column: 2, row: 1 }, '3');
    const cleared = clearRange(next, 's1', columnRange(0, 0));
    expect(activeWorksheet(cleared).cells).toEqual({ C2: '3' });
    expect(clearRange(cleared, 's1', columnRange(3, 3))).toBe(cleared);
  });

  it('adds and activates sheets and rejects duplicate ids', () => {
    const added = addWorksheet(book(), createWorksheet('s2', 'Sheet 2'));
    expect(added.activeSheetId).toBe('s2');
    expect(setActiveWorksheet(added, 's1').activeSheetId).toBe('s1');
    expect(setActiveWorksheet(added, 'missing')).toBe(added);
    expect(() => addWorksheet(added, createWorksheet('s1', 'Again'))).toThrow();
  });

  it('clamps worksheet bounds to at least one track', () => {
    const sheet = createWorksheet('s', 'S', { columnCount: 0, rowCount: -3 });
    expect([sheet.columnCount, sheet.rowCount]).toEqual([1, 1]);
  });
});

describe('sheet references', () => {
  it('resolves cells, blocks and whole tracks inside bounds', () => {
    expect(referenceSelection('b3', bounds)).toEqual({
      anchor: { column: 1, row: 2 },
      focus: { column: 1, row: 2 },
    });
    expect(referenceSelection('C4:A1', bounds)).toEqual({
      anchor: { column: 2, row: 3 },
      focus: { column: 0, row: 0 },
    });
    expect(referenceSelection('B:C', bounds)?.anchor).toEqual({
      column: 2,
      row: 9,
    });
    expect(referenceSelection('2:3', bounds)?.anchor).toEqual({
      column: 3,
      row: 2,
    });
  });

  it('rejects invalid and out-of-bounds references', () => {
    expect(referenceSelection('E1', bounds)).toBeNull();
    expect(referenceSelection('A11', bounds)).toBeNull();
    expect(referenceSelection('not a ref', bounds)).toBeNull();
  });

  it('formats the selection and steps within bounds', () => {
    const block = referenceSelection('A1:C4', bounds);
    expect(block && selectionReference(block)).toBe('A1:C4');
    const corner = { column: 3, row: 9 };
    expect(stepSelection(corner, 'right', bounds).focus).toEqual(corner);
    expect(stepSelection({ column: 0, row: 0 }, 'up', bounds).focus).toEqual({
      column: 0,
      row: 0,
    });
  });
});
