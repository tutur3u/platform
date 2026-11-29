import { rectRange } from '@tuturuuu/office-sheets-core/grid';
import { describe, expect, it } from 'vitest';
import {
  downloadName,
  fileSheetToWorksheet,
  fileStem,
  portableSheetNames,
  sourceToFileValue,
  worksheetsToFileWorkbook,
} from './sheets-file-model';
import {
  activeWorksheet,
  clearRange,
  createWorksheet,
  isFormulaCell,
  isLiteralCell,
  type SheetsWorkbook,
  type SheetsWorksheet,
  setCellSource,
} from './workbook-model';

const A1 = { column: 0, row: 0 };
const B1 = { column: 1, row: 0 };
const fallback = (position: number) => `Sheet ${position}`;

function literalSheet(): SheetsWorksheet {
  return {
    ...createWorksheet('s1', 'Data', { columnCount: 4, rowCount: 4 }),
    cells: { A1: '=1+1', B1: '=SUM(A1:A2)' },
    literals: { A1: true },
  };
}

const book = (sheet: SheetsWorksheet): SheetsWorkbook => ({
  sheets: [sheet],
  activeSheetId: sheet.id,
});

describe('literal cell metadata', () => {
  it('keeps a marked =source as text and an unmarked one as a formula', () => {
    const sheet = literalSheet();
    expect(isLiteralCell(sheet, A1)).toBe(true);
    expect(isFormulaCell(sheet, A1)).toBe(false);
    expect(isFormulaCell(sheet, B1)).toBe(true);
  });

  it('reads a worksheet stored without literals as before', () => {
    const legacy: SheetsWorksheet = { ...literalSheet(), literals: undefined };
    expect(isFormulaCell(legacy, A1)).toBe(true);
  });

  it('keeps the mark for an unchanged commit and drops it for typed input', () => {
    const start = book(literalSheet());
    expect(setCellSource(start, 's1', A1, '=1+1')).toBe(start);
    const typed = activeWorksheet(setCellSource(start, 's1', A1, '=2+2'));
    expect(typed.cells.A1).toBe('=2+2');
    expect(typed.literals).toBeUndefined();
    expect(isFormulaCell(typed, A1)).toBe(true);
  });

  it('drops marks for cleared cells', () => {
    const range = rectRange(A1, B1);
    const cleared = activeWorksheet(
      clearRange(book(literalSheet()), 's1', range)
    );
    expect(cleared.cells).toEqual({});
    expect('literals' in cleared).toBe(false);
  });
});

describe('typed file conversion', () => {
  it('types literals as strings, formulas as formulas, canonical numbers as numbers', () => {
    expect(sourceToFileValue('=1+1', true)).toEqual({
      kind: 'string',
      text: '=1+1',
    });
    expect(sourceToFileValue('=A1', false)).toEqual({
      kind: 'formula',
      formula: '=A1',
    });
    expect(sourceToFileValue('42', false)).toEqual({
      kind: 'number',
      value: 42,
    });
    expect(sourceToFileValue('-3.5', false)).toEqual({
      kind: 'number',
      value: -3.5,
    });
    for (const text of [
      '007',
      '1.50',
      '1e3',
      '-0',
      ' 1',
      '42',
      '9007199254740993',
    ]) {
      const literal = text === '42';
      expect(sourceToFileValue(text, literal)).toEqual({
        kind: 'string',
        text,
      });
    }
  });

  it('round-trips literal text byte for byte through the file model', () => {
    const file = worksheetsToFileWorkbook([literalSheet()], fallback);
    const [first] = file.sheets;
    if (!first) throw new Error('expected one sheet');
    const back = fileSheetToWorksheet(first, 's2', 'Data');
    expect(back.cells).toEqual({ A1: '=1+1', B1: '=SUM(A1:A2)' });
    expect(back.literals).toEqual({ A1: true });
  });

  it('marks only =sources from imported strings and grows bounds to fit', () => {
    const sheet = fileSheetToWorksheet(
      {
        name: 'x',
        cells: [
          { column: 0, row: 0, value: { kind: 'string', text: '=cmd' } },
          { column: 1, row: 0, value: { kind: 'string', text: '+1' } },
          { column: 2, row: 0, value: { kind: 'string', text: '=' } },
          { column: 39, row: 1999, value: { kind: 'string', text: 'far' } },
        ],
      },
      's3',
      'Import',
      { columnCount: 26, rowCount: 1000 }
    );
    expect(sheet.literals).toEqual({ A1: true });
    expect(sheet.columnCount).toBe(40);
    expect(sheet.rowCount).toBe(2000);
    expect(sheet.cells.AN2000).toBe('far');
  });

  it('omits literals when an import has none', () => {
    const sheet = fileSheetToWorksheet(
      {
        name: 'x',
        cells: [{ column: 0, row: 0, value: { kind: 'number', value: 1 } }],
      },
      's4',
      'Plain'
    );
    expect('literals' in sheet).toBe(false);
  });

  it('skips unparseable and out-of-bounds keys on export', () => {
    const sheet: SheetsWorksheet = {
      ...createWorksheet('s1', 'Data', { columnCount: 2, rowCount: 2 }),
      cells: { A1: 'a', nope: 'b', C1: 'c', A2: '' },
    };
    const file = worksheetsToFileWorkbook([sheet], fallback);
    expect(file.sheets[0]?.cells).toEqual([
      { column: 0, row: 0, value: { kind: 'string', text: 'a' } },
    ]);
  });
});

describe('names', () => {
  it('makes sheet names portable and case-insensitively unique', () => {
    expect(
      portableSheetNames(
        ['Q1/Q2', 'data', 'Data', "'quoted'", '   ', 'x'.repeat(40)],
        fallback
      )
    ).toEqual([
      'Q1 Q2',
      'data',
      'Data (2)',
      'quoted',
      'Sheet 5',
      'x'.repeat(31),
    ]);
  });

  it('derives file stems and safe download names', () => {
    expect(fileStem('C:\\in\\report.final.csv', 'Sheet')).toBe('report.final');
    expect(fileStem('.csv', 'Sheet')).toBe('.csv');
    expect(fileStem('', 'Sheet')).toBe('Sheet');
    expect(downloadName('a/b:c', 'csv')).toBe('a b c.csv');
    expect(downloadName('..', 'xlsx')).toBe('sheet.xlsx');
  });
});
