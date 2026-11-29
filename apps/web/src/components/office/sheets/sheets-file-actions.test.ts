import { createRequire } from 'node:module';
import { SheetFileError } from '@tuturuuu/office-sheets-core/file-csv';
import { XLSX } from '@tuturuuu/ui/xlsx';
import { describe, expect, it, vi } from 'vitest';
import {
  createSheetJsWriter,
  readBoundedFile,
  toSheetJsWorkbook,
} from './sheets-file-adapters';
import {
  exportWorkbookXlsx,
  exportWorksheetCsv,
  importCsvWorksheet,
  readXlsxWorkbook,
} from './sheets-file-actions';
import {
  createWorksheet,
  isFormulaCell,
  isLiteralCell,
  type SheetsWorkbook,
} from './workbook-model';

const {
  JSDOM,
}: {
  JSDOM: new (html: string) => {
    window: { DOMParser: typeof DOMParser; close(): void };
  };
} = createRequire(import.meta.url)('jsdom');

const fallback = (position: number) => `Sheet ${position}`;
const csv = (text: string) => new Blob([text], { type: 'text/csv' });

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof SheetFileError) return error.code;
    throw error;
  }
  throw new Error('expected SheetFileError');
}

describe('CSV import', () => {
  it('keeps formula-like fields as literal text with their original bytes', async () => {
    const sheet = await importCsvWorksheet(
      csv('﻿=1+1,"=HYPERLINK(""http://x"",""y"")",42\r\n+5, =A1,@x\r\n'),
      { id: 's1', name: 'Import' }
    );
    expect(sheet.cells).toEqual({
      A1: '=1+1',
      B1: '=HYPERLINK("http://x","y")',
      C1: '42',
      A2: '+5',
      B2: ' =A1',
      C2: '@x',
    });
    expect(sheet.literals).toEqual({ A1: true, B1: true });
    expect(isFormulaCell(sheet, { column: 0, row: 0 })).toBe(false);
    expect(isLiteralCell(sheet, { column: 1, row: 1 })).toBe(false);
  });

  it('round-trips decimal-comma text and leading zeros through the file adapters', async () => {
    const sheet = await importCsvWorksheet(csv('"12,50","0012"'), {
      id: 's1',
      name: 'Amounts',
    });
    expect(sheet.cells).toEqual({ A1: '12,50', B1: '0012' });

    const exported = exportWorksheetCsv(sheet, fallback);
    expect(exported).toBe('"12,50","0012"');
    const reopened = await importCsvWorksheet(csv(exported), {
      id: 's2',
      name: 'Reopened',
    });
    expect(reopened.cells).toEqual(sheet.cells);
  });

  it('rejects an oversized file before reading it', async () => {
    const file = csv('a,b');
    const read = vi.spyOn(file, 'slice');
    expect(
      await codeOf(() =>
        importCsvWorksheet(file, {
          id: 's1',
          name: 'Import',
          limits: { maxInputBytes: 2 },
        })
      )
    ).toBe('input-bytes');
    expect(read).not.toHaveBeenCalled();
  });

  it('reports parser and encoding failures as file errors', async () => {
    const parse = () => {
      throw new Error('boom');
    };
    expect(
      await codeOf(() =>
        importCsvWorksheet(csv('a'), {
          id: 's1',
          name: 'Import',
          parser: { parse },
        })
      )
    ).toBe('csv-parse');
    expect(
      await codeOf(() =>
        importCsvWorksheet(new Blob([new Uint8Array([0xff, 0xfe, 0x41])]), {
          id: 's1',
          name: 'Import',
        })
      )
    ).toBe('csv-parse');
  });
});

describe('readBoundedFile', () => {
  it('stops at the limit when the declared size under-reports', async () => {
    const real = new Blob([new Uint8Array(10)]);
    const lying = {
      size: 1,
      slice: (start?: number, end?: number) => real.slice(start, end),
    } as unknown as Blob;
    expect(await codeOf(() => readBoundedFile(lying, 4))).toBe('input-bytes');
  });

  it('returns the bytes within the limit', async () => {
    const bytes = await readBoundedFile(new Blob(['abc']), 3);
    expect([...bytes]).toEqual([0x61, 0x62, 0x63]);
  });
});

const workbook: SheetsWorkbook = {
  activeSheetId: 's1',
  sheets: [
    {
      ...createWorksheet('s1', 'Data', { columnCount: 4, rowCount: 4 }),
      cells: { A1: '=1+1', B1: '=SUM(C1:C2)', C1: '2', C2: '3', D1: 'text' },
      literals: { A1: true },
    },
    { ...createWorksheet('s2', 'data', { columnCount: 2, rowCount: 2 }) },
  ],
};

describe('CSV export', () => {
  it('guards formula-like text and formulas so a spreadsheet will not run them', () => {
    const [sheet] = workbook.sheets;
    if (!sheet) throw new Error('expected a sheet');
    expect(exportWorksheetCsv(sheet, fallback)).toBe(
      `"'=1+1","'=SUM(C1:C2)","2","text"\r\n"","","3",""`
    );
  });
});

it('round-trips a real XLSX while keeping formula-looking text literal', async () => {
  const dom = new JSDOM('');
  vi.stubGlobal('DOMParser', dom.window.DOMParser);
  try {
    const bytes = await exportWorkbookXlsx(workbook, fallback);
    const result = await readXlsxWorkbook(new Blob([new Uint8Array(bytes)]));
    expect(result.sheets.map(({ name }) => name)).toEqual(['Data', 'data (2)']);
    expect(result.sheets[0]?.cells).toEqual(
      expect.arrayContaining([
        { column: 0, row: 0, value: { kind: 'string', text: '=1+1' } },
        {
          column: 1,
          row: 0,
          value: { kind: 'formula', formula: '=SUM(C1:C2)' },
        },
        { column: 2, row: 0, value: { kind: 'number', value: 2 } },
        { column: 3, row: 0, value: { kind: 'string', text: 'text' } },
      ])
    );
  } finally {
    vi.unstubAllGlobals();
    dom.window.close();
  }
});

describe('XLSX export', () => {
  it('builds SheetJS cells without parsing strings', () => {
    const book = toSheetJsWorkbook({
      sheets: [
        {
          name: 'Data',
          cells: [
            { column: 0, row: 0, value: { kind: 'string', text: '=1+1' } },
            { column: 1, row: 0, value: { kind: 'formula', formula: '=A2' } },
            { column: 0, row: 1, value: { kind: 'boolean', value: true } },
          ],
        },
      ],
    });
    expect(book.Sheets.Data).toEqual({
      A1: { t: 's', v: '=1+1' },
      B1: { t: 'z', f: 'A2' },
      A2: { t: 'b', v: true },
      '!ref': 'A1:B2',
    });
  });

  it('enforces the output byte limit', async () => {
    expect(
      await codeOf(() =>
        exportWorkbookXlsx(
          workbook,
          fallback,
          { maxOutputBytes: 16 },
          createSheetJsWriter(XLSX)
        )
      )
    ).toBe('output-bytes');
  });
});
