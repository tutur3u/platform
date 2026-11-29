import { createRequire } from 'node:module';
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
import { createSheetJsWriter } from './sheets-file-adapters';

const {
  JSDOM,
}: {
  JSDOM: new (html: string) => {
    window: { DOMParser: typeof DOMParser; close(): void };
  };
} = createRequire(import.meta.url)('jsdom');

describe('SheetJS XLSX write -> OOXML import round-trip', () => {
  it('preserves formulas, literal =strings, booleans, numbers, XML entities, and empty sheets', async () => {
    const dom = new JSDOM('');
    try {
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
        createOoxmlEntryParser(new dom.window.DOMParser())
      );

      expect(parsed).toEqual(source);
    } finally {
      dom.window.close();
    }
  });
});

it('recalculates date serial differences and rounded money after XLSX round-trip', async () => {
  const dom = new JSDOM('');
  try {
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
      createOoxmlEntryParser(new dom.window.DOMParser())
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
  } finally {
    dom.window.close();
  }
});
