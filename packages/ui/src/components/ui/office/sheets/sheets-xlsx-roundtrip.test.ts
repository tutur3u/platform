import { createOoxmlEntryParser } from '@tuturuuu/office-sheets-core/file-ooxml';
import {
  type SheetFileWorkbook,
  writeXlsx,
} from '@tuturuuu/office-sheets-core/file-xlsx';
import { importXlsx } from '@tuturuuu/office-sheets-core/file-xlsx-import';
import {
  calculateFormulas,
  type SheetInputCell,
} from '@tuturuuu/office-sheets-core/formula';
import { XLSX } from '@tuturuuu/ui/xlsx';
import { describe, expect, it } from 'vitest';
import { exportWorkbookXlsx, parseFileWorksheets } from './sheets-file-actions';
import { createSheetJsWriter } from './sheets-file-adapters';
import { createWorksheet } from './workbook-model';

describe('SheetJS XLSX write -> OOXML import round-trip', () => {
  it('preserves formulas, literal =strings, booleans, numbers, XML entities, and empty sheets', async () => {
    const source: SheetFileWorkbook = {
      sheets: [
        {
          name: 'Budget',
          cells: [
            { row: 0, column: 0, value: { kind: 'string', text: '=1+1' } },
            {
              row: 0,
              column: 1,
              value: { kind: 'string', text: 'R&D <Q1> "Ops"' },
            },
            { row: 0, column: 2, value: { kind: 'number', value: 0 } },
            { row: 0, column: 3, value: { kind: 'number', value: -3.5 } },
            { row: 1, column: 0, value: { kind: 'boolean', value: true } },
            { row: 1, column: 1, value: { kind: 'boolean', value: false } },
            {
              row: 1,
              column: 2,
              value: { kind: 'formula', formula: '=SUM(C1:D1)' },
            },
            {
              row: 1,
              column: 3,
              value: { kind: 'formula', formula: '=IF(A2,42,0)' },
            },
          ],
        },
        { name: 'EmptySheet', cells: [] },
      ],
    };

    const bytes = writeXlsx(source, createSheetJsWriter(XLSX));
    const parsed = await importXlsx(
      bytes,
      createOoxmlEntryParser(new DOMParser())
    );

    expect(parsed).toEqual(source);
  });
});

it('recalculates date serial differences and rounded money after XLSX round-trip', async () => {
  const source: SheetFileWorkbook = {
    sheets: [
      {
        name: 'Invoice',
        cells: [
          { row: 0, column: 0, value: { kind: 'number', value: 45_292.75 } },
          { row: 0, column: 1, value: { kind: 'number', value: 45_293.25 } },
          {
            row: 0,
            column: 2,
            value: { kind: 'formula', formula: '=24*(B1-A1)' },
          },
          { row: 1, column: 0, value: { kind: 'number', value: 19.99 } },
          { row: 1, column: 1, value: { kind: 'number', value: 0.075 } },
          {
            row: 1,
            column: 2,
            value: { kind: 'formula', formula: '=ROUND(A2*(1+B2),2)' },
          },
        ],
      },
    ],
  };
  const parsed = await importXlsx(
    writeXlsx(source, createSheetJsWriter(XLSX)),
    createOoxmlEntryParser(new DOMParser())
  );
  expect(parsed).toEqual(source);

  const results = await calculateFormulas(
    parsed.sheets.map(({ name, cells }) => ({
      name,
      cells: cells.flatMap<SheetInputCell>(({ row, column, value }) => {
        if (value.kind === 'number')
          return [{ row, column, kind: 'value', value: value.value }];
        if (value.kind === 'formula')
          return [{ row, column, kind: 'formula', source: value.formula }];
        return [];
      }),
    }))
  );
  expect(results.map(({ value }) => value)).toEqual([12, 21.49]);
});

it('writes numbers with zeros at the end as numbers and reads back what was typed', async () => {
  const cells = {
    A1: '12.50',
    A2: '3',
    A3: '=SUM(A1:A2)',
    B1: '10.00',
    B2: '1.0',
    B3: '-1.50',
    B4: '0.00',
    B5: '19.99',
    C1: '007',
    C2: '0901234567',
    C3: '+84901234567',
    C4: '12,50',
    C5: '1.500.000',
    C6: '-0.00',
  };
  const sheet = {
    ...createWorksheet('s1', 'Prices', { columnCount: 4, rowCount: 8 }),
    cells,
  };
  const bytes = await exportWorkbookXlsx(
    { sheets: [sheet], activeSheetId: 's1' },
    (position) => `Sheet ${position}`
  );

  // SheetJS reads the file as another program would.
  const other = XLSX.read(bytes, { type: 'array', cellNF: true }).Sheets.Prices;
  expect(other?.A1).toMatchObject({ t: 'n', v: 12.5, z: '0.00', w: '12.50' });
  expect(other?.B1).toMatchObject({ t: 'n', v: 10, z: '0.00', w: '10.00' });
  expect(other?.B2).toMatchObject({ t: 'n', v: 1, z: '0.0', w: '1.0' });
  expect(other?.C1).toMatchObject({ t: 's', v: '007' });
  expect(other?.C2).toMatchObject({ t: 's', v: '0901234567' });

  const [back] = await parseFileWorksheets(
    new File([new Uint8Array(bytes)], 'prices.xlsx'),
    { createSheetId: () => 's2', fallbackName: 'Prices' }
  );
  expect(back?.cells).toEqual(cells);
  expect(back?.literals).toBeUndefined();
});
