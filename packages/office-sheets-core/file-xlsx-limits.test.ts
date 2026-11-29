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
});
