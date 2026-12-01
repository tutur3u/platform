import { describe, expect, it, vi } from 'vitest';
import {
  buildZip,
  serverParser,
  singleSheetEntries,
  u16,
  workbookToEntries,
} from './_xlsx-test-fixtures.js';
import { SheetFileError } from './file-limits.js';
import { MAIN } from './file-ooxml-xml.js';
import { importXlsx } from './file-xlsx-import.js';

async function errorCodeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof SheetFileError) return error.code;
    throw error;
  }
  throw new Error('Expected SheetFileError');
}

describe('server-side XLSX import size, zip-bomb, and archive integrity guards', () => {
  it('rejects oversized inputs before reading the ZIP directory', async () => {
    const validBytes = await buildZip(
      workbookToEntries({ sheets: [{ name: 'S', cells: [] }] })
    );
    expect(
      await errorCodeOf(() =>
        importXlsx(validBytes, serverParser(), {
          limits: { maxInputBytes: validBytes.byteLength - 1 },
        })
      )
    ).toBe('input-bytes');
  });

  it('blocks default-ratio zip bombs, lying headers, oversized entries, and string amplification', async () => {
    // 64 KiB of spaces compresses >400x, tripping the default 200x ratio cap before DOM parsing.
    const spyParser = { parse: vi.fn() };
    const bombArchive = await buildZip(
      singleSheetEntries(
        `<worksheet xmlns="${MAIN}">${' '.repeat(65_536)}<sheetData/></worksheet>`
      )
    );
    await expect(importXlsx(bombArchive, spyParser)).rejects.toThrow(
      'Declared ZIP expansion'
    );
    expect(spyParser.parse).not.toHaveBeenCalled();

    // Under-reported size in both headers fails during streaming inflate.
    const lyingZip = await buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        body: `<worksheet xmlns="${MAIN}">${' '.repeat(2048)}<sheetData/></worksheet>`,
        deflate: true,
        declaredSize: 32,
      },
    ]);
    await expect(importXlsx(lyingZip, serverParser())).rejects.toThrow(
      'Actual ZIP expansion'
    );

    // Over-reported size fails expanded-size check.
    const overReportedZip = await buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        body: `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
        deflate: true,
        declaredSize: 128,
      },
    ]);
    await expect(importXlsx(overReportedZip, serverParser())).rejects.toThrow(
      'ZIP expanded size mismatch'
    );

    // Stored entry larger than maxEntryBytes is rejected.
    const oversizedStored = await buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        body: `<worksheet xmlns="${MAIN}">${' '.repeat(256)}<sheetData/></worksheet>`,
        deflate: false,
      },
    ]);
    await expect(
      importXlsx(oversizedStored, serverParser(), { maxEntryBytes: 64 })
    ).rejects.toThrow('Declared ZIP expansion');

    // Logical shared-string amplification: one 400-char string referenced 20 times (8000 chars)
    // stays under the raw XML byte budget (4000) but trips the OOXML text expansion limit.
    const amplified = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'Amp',
            cells: Array.from({ length: 20 }, (_, row) => ({
              row,
              column: 0,
              value: { kind: 'string' as const, text: 'x'.repeat(400) },
            })),
          },
        ],
      })
    );
    expect(
      await errorCodeOf(() =>
        importXlsx(amplified, serverParser(), {
          limits: { maxExpandedBytes: 4000 },
        })
      )
    ).toBe('dimensions');
  });

  it('enforces maxZipEntries, maxSheets, maxCells, and maxCellChars bounds', async () => {
    const twoSheets = await buildZip(
      workbookToEntries({
        sheets: [
          { name: 'One', cells: [] },
          { name: 'Two', cells: [] },
        ],
      })
    );
    expect(
      await errorCodeOf(() =>
        importXlsx(twoSheets, serverParser(), { limits: { maxSheets: 1 } })
      )
    ).toBe('dimensions');

    expect(
      await errorCodeOf(() =>
        importXlsx(twoSheets, serverParser(), { limits: { maxZipEntries: 3 } })
      )
    ).toBe('xlsx-archive');

    const longCell = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'One',
            cells: [
              { row: 0, column: 0, value: { kind: 'string', text: 'abcdef' } },
            ],
          },
        ],
      })
    );
    expect(
      await errorCodeOf(() =>
        importXlsx(longCell, serverParser(), { limits: { maxCellChars: 4 } })
      )
    ).toBe('value');

    const crossSheetCells = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'One',
            cells: [
              { row: 0, column: 0, value: { kind: 'number', value: 1 } },
              { row: 0, column: 1, value: { kind: 'number', value: 2 } },
            ],
          },
          {
            name: 'Two',
            cells: [{ row: 0, column: 0, value: { kind: 'number', value: 3 } }],
          },
        ],
      })
    );
    expect(
      await errorCodeOf(() =>
        importXlsx(crossSheetCells, serverParser(), { limits: { maxCells: 2 } })
      )
    ).toBe('dimensions');
  });

  it('rejects tampered ZIP structure: bad CRC, corrupt DEFLATE, header mismatch, traversal, and extra fields', async () => {
    const badCrc = await buildZip(
      singleSheetEntries(
        `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
        {
          'xl/worksheets/sheet1.xml': {
            name: 'xl/worksheets/sheet1.xml',
            body: `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
            deflate: true,
            crcOverride: 0xdeadbeef,
          },
        }
      )
    );
    await expect(importXlsx(badCrc, serverParser())).rejects.toThrow(
      'ZIP checksum mismatch'
    );

    const corruptDeflate = await buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        body: 'placeholder',
        deflate: true,
        rawCompressed: Uint8Array.from([0xff, 0xff, 0x00, 0x01, 0x02]),
        declaredSize: 32,
      },
    ]);
    await expect(importXlsx(corruptDeflate, serverParser())).rejects.toThrow(
      'Invalid raw DEFLATE payload'
    );

    const mismatchedHeaders = await buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        body: `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
        deflate: true,
        localDeclaredSize: 1,
      },
    ]);
    await expect(importXlsx(mismatchedHeaders, serverParser())).rejects.toThrow(
      'local header disagrees'
    );

    const traversal = await buildZip([
      { name: 'xl/../evil.xml', body: '<x/>', deflate: false },
    ]);
    await expect(importXlsx(traversal, serverParser())).rejects.toThrow(
      'Unsafe or duplicate ZIP entry name'
    );

    const duplicateCase = await buildZip([
      { name: 'xl/workbook.xml', body: '<workbook/>' },
      { name: 'XL/WORKBOOK.XML', body: '<workbook/>' },
    ]);
    await expect(importXlsx(duplicateCase, serverParser())).rejects.toThrow(
      'Unsafe or duplicate ZIP entry name'
    );

    const zip64Extra = await buildZip([
      {
        name: 'xl/workbook.xml',
        body: '<workbook/>',
        extra: [...u16(0x0001), ...u16(0)],
      },
    ]);
    await expect(importXlsx(zip64Extra, serverParser())).rejects.toThrow(
      'Unsupported ZIP extra field'
    );

    const encrypted = await buildZip([
      {
        name: 'xl/workbook.xml',
        body: '<workbook/>',
        flags: 0x0001,
      },
    ]);
    await expect(importXlsx(encrypted, serverParser())).rejects.toThrow(
      'Unsupported ZIP entry'
    );

    const trailingBytes = await buildZip(
      workbookToEntries({ sheets: [{ name: 'S', cells: [] }] }),
      { trailing: [0x00] }
    );
    await expect(importXlsx(trailingBytes, serverParser())).rejects.toThrow(
      'Missing terminal ZIP end record'
    );

    const nonContiguous = await buildZip(
      workbookToEntries({ sheets: [{ name: 'S', cells: [] }] }),
      { gapBytes: 4 }
    );
    await expect(importXlsx(nonContiguous, serverParser())).rejects.toThrow(
      'Noncontiguous ZIP entries'
    );
  });

  it('enforces ratio/entry caps, cumulative deflated expansion, and hard entry-count ceilings', async () => {
    const valid = await buildZip(
      workbookToEntries({ sheets: [{ name: 'S', cells: [] }] })
    );

    for (const options of [
      { maxCompressionRatio: 0 },
      { maxCompressionRatio: -1 },
      { maxCompressionRatio: 201 },
      { maxCompressionRatio: 1.5 },
      { maxEntryBytes: 0 },
      { maxEntryBytes: 8 * 1024 * 1024 + 1 },
    ]) {
      expect(
        await errorCodeOf(() => importXlsx(valid, serverParser(), options))
      ).toBe('xlsx-archive');
    }

    // Exact maxZipEntries boundary: a 5-entry workbook passes at 5 and fails at 4.
    const fiveEntries = workbookToEntries({
      sheets: [{ name: 'S', cells: [] }],
    });
    expect(fiveEntries).toHaveLength(5);
    const fiveEntryZip = await buildZip(fiveEntries);
    await expect(
      importXlsx(fiveEntryZip, serverParser(), { limits: { maxZipEntries: 5 } })
    ).resolves.toEqual({ sheets: [{ name: 'S', cells: [] }] });
    expect(
      await errorCodeOf(() =>
        importXlsx(fiveEntryZip, serverParser(), {
          limits: { maxZipEntries: 4 },
        })
      )
    ).toBe('xlsx-archive');

    // Empty 0-entry ZIP and >1024-entry ZIP (default hard ceiling) are rejected before parsing.
    const spyParser = { parse: vi.fn() };
    await expect(importXlsx(await buildZip([]), spyParser)).rejects.toThrow(
      'Unsupported ZIP directory'
    );
    const tooManyEntries = await buildZip(
      Array.from({ length: 1_025 }, (_, index) => ({
        name: `xl/worksheets/sheet${index + 1}.xml`,
        body: '<worksheet/>',
        deflate: false,
      }))
    );
    await expect(importXlsx(tooManyEntries, spyParser)).rejects.toThrow(
      'Unsupported ZIP directory'
    );
    expect(spyParser.parse).not.toHaveBeenCalled();

    // Multi-entry deflated workbook stays below per-entry and ratio limits yet exceeds cumulative budget.
    const multiSheet = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'A',
            cells: Array.from({ length: 15 }, (_, row) => ({
              row,
              column: 0,
              value: { kind: 'number', value: row + 1 },
            })),
          },
          {
            name: 'B',
            cells: Array.from({ length: 15 }, (_, row) => ({
              row,
              column: 0,
              value: { kind: 'number', value: row + 100 },
            })),
          },
        ],
      })
    );
    await expect(
      importXlsx(multiSheet, serverParser(), {
        maxEntryBytes: 2048,
        limits: { maxExpandedBytes: 2200 },
      })
    ).rejects.toThrow('Declared ZIP expansion');
  });

  it('rejects traversal variants, unsafe names, nested archive paths, and OOXML formula budgets', async () => {
    const spyParser = { parse: vi.fn() };
    const unsafeNames = [
      '../xl/workbook.xml',
      '../../etc/passwd',
      'xl/worksheets/..',
      './xl/workbook.xml',
      'xl/./workbook.xml',
      '/xl/workbook.xml',
      'xl//workbook.xml',
      'xl/worksheets/',
      'xl\\..\\evil.xml',
      `${'a/'.repeat(128)}x.xml`,
    ];
    for (const name of unsafeNames) {
      const archive = await buildZip([{ name, body: '<x/>', deflate: false }]);
      await expect(importXlsx(archive, spyParser), name).rejects.toThrow(
        'Unsafe or duplicate ZIP entry name'
      );
    }

    const nonAsciiName = await buildZip([
      { name: 'xl/báo.xml', body: '<x/>', deflate: false },
    ]);
    await expect(importXlsx(nonAsciiName, spyParser)).rejects.toThrow(
      'Invalid ZIP entry name'
    );

    const nestedPaths = [
      'xl/worksheets/nested/sheet1.xml',
      'xl/worksheets/a/b/sheet1.xml',
      'xl/embeddings/nested.xlsx',
      'nested.zip',
      'docProps/sub/core.xml',
    ];
    for (const name of nestedPaths) {
      const archive = await buildZip([{ name, body: '<x/>', deflate: false }]);
      await expect(importXlsx(archive, spyParser), name).rejects.toThrow(
        'Unsupported XLSX package part'
      );
    }
    expect(spyParser.parse).not.toHaveBeenCalled();

    // OOXML formula count (>256) and reference budget (>65536) reject during parsing.
    const tooManyFormulas = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'F',
            cells: Array.from({ length: 257 }, (_, row) => ({
              row,
              column: 0,
              value: { kind: 'formula', formula: '=1+1' },
            })),
          },
        ],
      })
    );
    expect(
      await errorCodeOf(() => importXlsx(tooManyFormulas, serverParser()))
    ).toBe('dimensions');

    const tooManyRefs = await buildZip(
      workbookToEntries({
        sheets: [
          {
            name: 'R',
            cells: Array.from({ length: 17 }, (_, row) => ({
              row,
              column: 4,
              value: { kind: 'formula', formula: '=SUM(A1:D1024)' },
            })),
          },
        ],
      })
    );
    expect(
      await errorCodeOf(() => importXlsx(tooManyRefs, serverParser()))
    ).toBe('dimensions');
  });
});
