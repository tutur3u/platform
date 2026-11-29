import { createRequire } from 'node:module';
import { createOoxmlEntryParser } from '@tuturuuu/office-sheets-core/file-ooxml';
import {
  type SheetFileWorkbook,
  writeXlsx,
} from '@tuturuuu/office-sheets-core/file-xlsx';
import { importXlsx } from '@tuturuuu/office-sheets-core/file-xlsx-import';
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
