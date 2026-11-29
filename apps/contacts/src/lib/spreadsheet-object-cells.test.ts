import { XLSX } from '@tuturuuu/ui/xlsx';
import {
  escapeSpreadsheetFormula,
  escapeSpreadsheetMatrix,
  escapeSpreadsheetRows,
  matrixToSafeCsv,
} from '@tuturuuu/utils/csv-safe';
import { describe, expect, it } from 'vitest';

// Untrusted JSON columns can hold arrays and objects. SheetJS reads an array
// or an `{ f }` / `{ t, v }` object as a cell (formula) and exceljs reads
// `{ formula }` the same way, so every one must be written as escaped text.
const hostileCells = [
  ['=HYPERLINK("https://attacker.example","x")', 'b'],
  [['=cmd|calc', 'x'], ['y']],
  { f: 'HYPERLINK("https://attacker.example")' },
  { t: 'n', v: 1 },
] as const;

const expectedText = [
  `'=HYPERLINK("https://attacker.example","x"), b`,
  `'=cmd|calc, x, y`,
  '{"f":"HYPERLINK(\\"https://attacker.example\\")"}',
  '{"t":"n","v":1}',
];

function roundTrip(sheet: XLSX.WorkSheet) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Export');
  const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const read = XLSX.read(bytes, { type: 'array', cellFormula: true });
  return read.Sheets.Export as XLSX.WorkSheet;
}

function expectTextCells(sheet: XLSX.WorkSheet, addresses: string[]) {
  addresses.forEach((address, index) => {
    const cell = sheet[address] as XLSX.CellObject | undefined;
    expect(cell, address).toMatchObject({ t: 's', v: expectedText[index] });
    expect(cell?.f, address).toBeUndefined();
  });
}

describe('array and object cells', () => {
  it('are escaped text in CSV', () => {
    expect(matrixToSafeCsv([[...hostileCells]])).toBe(
      expectedText.map((text) => `"${text.replaceAll('"', '""')}"`).join(',')
    );
  });

  it('are text cells without formulas in aoa_to_sheet', () => {
    const sheet = XLSX.utils.aoa_to_sheet(
      escapeSpreadsheetMatrix([[...hostileCells]])
    );
    expectTextCells(sheet, ['A1', 'B1', 'C1', 'D1']);
    expectTextCells(roundTrip(sheet), ['A1', 'B1', 'C1', 'D1']);
  });

  it('are text cells without formulas in json_to_sheet', () => {
    const sheet = XLSX.utils.json_to_sheet(
      escapeSpreadsheetRows([
        {
          a: hostileCells[0],
          b: hostileCells[1],
          c: hostileCells[2],
          d: hostileCells[3],
        },
      ])
    );
    expectTextCells(sheet, ['A2', 'B2', 'C2', 'D2']);
    expectTextCells(roundTrip(sheet), ['A2', 'B2', 'C2', 'D2']);
  });

  it('are text cells without formulas in exceljs rows', async () => {
    const { ValueType, Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Export');
    const row = sheet.addRow(
      [
        ...hostileCells,
        { formula: 'HYPERLINK("https://attacker.example")' },
      ].map(escapeSpreadsheetFormula)
    );

    const loaded = new Workbook();
    await loaded.xlsx.load(
      (await workbook.xlsx.writeBuffer()) as unknown as Parameters<
        typeof loaded.xlsx.load
      >[0]
    );
    const readRow = loaded.getWorksheet('Export')?.getRow(row.number);
    [
      ...expectedText,
      '{"formula":"HYPERLINK(\\"https://attacker.example\\")"}',
    ].forEach((text, index) => {
      const cell = readRow?.getCell(index + 1);
      expect(cell?.type).toBe(ValueType.String);
      expect(cell?.value).toBe(text);
    });
  });
});
