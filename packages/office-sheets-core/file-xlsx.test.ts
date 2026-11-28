import { describe, expect, it } from 'vitest';
import { SheetFileError } from './file-limits.js';
import type { SheetFileWorkbook } from './file-values.js';
import {
  HARD_FILE_LIMITS,
  inspectXlsxDeclaredExpansion,
  SHEETJS_CE,
  toXlsxWriteModel,
  writeXlsx,
  XLSX_IMPORT,
} from './file-xlsx.js';
import * as xlsx from './file-xlsx.js';

const text = (value: string) => ({ kind: 'string' as const, text: value });
const formula = (value: string) => ({
  kind: 'formula' as const,
  formula: value,
});

function capture(run: () => unknown): SheetFileError {
  try {
    run();
  } catch (error) {
    if (error instanceof SheetFileError) return error;
    throw error;
  }
  throw new Error('expected SheetFileError');
}

function u16(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value: number): number[] {
  return [
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  ];
}

interface ZipEntry {
  readonly name: string;
  readonly data: readonly number[];
  readonly method?: number;
  readonly usz?: number;
  readonly flags?: number;
  readonly localUsz?: number;
  readonly extra?: readonly number[];
}

function buildZip(
  entries: readonly ZipEntry[],
  comment: readonly number[] = []
): Uint8Array {
  const locals: number[] = [];
  const central: number[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = [...new TextEncoder().encode(entry.name)];
    const method = entry.method ?? 0;
    const data = [...entry.data];
    const csz = data.length;
    const usz = entry.usz ?? csz;
    const flags = entry.flags ?? 0;
    const localUsz = entry.localUsz ?? usz;
    const extra = [...(entry.extra ?? [])];
    locals.push(
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(csz),
      ...u32(localUsz),
      ...u16(name.length),
      ...u16(extra.length),
      ...name,
      ...extra,
      ...data
    );
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(csz),
      ...u32(usz),
      ...u16(name.length),
      ...u16(extra.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...name,
      ...extra
    );
    offset = locals.length;
  }
  const centralOffset = locals.length;
  return Uint8Array.from([
    ...locals,
    ...central,
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(central.length),
    ...u32(centralOffset),
    ...u16(comment.length),
    ...comment,
  ]);
}

const stored = buildZip(
  [{ name: 'xl/workbook.xml', data: [...new TextEncoder().encode('<x/>')] }],
  [9, 9, 9, 9]
);

describe('XLSX license and closed import', () => {
  it('records the vendored SheetJS CE license and does not export a byte parser', () => {
    expect(SHEETJS_CE).toEqual({
      package: 'xlsx',
      version: '0.20.3',
      license: 'Apache-2.0',
      copyright: 'Copyright (C) 2012-present SheetJS LLC',
      vendor: 'packages/ui/vendor/xlsx-0.20.3.tgz',
    });
    expect(XLSX_IMPORT.available).toBe(false);
    expect(XLSX_IMPORT.authorizesParse).toBe(false);
    expect(XLSX_IMPORT.reason).toMatch(/0\.20\.3/);
    expect(XLSX_IMPORT.reason).toMatch(/Apache-2\.0/);
    expect(XLSX_IMPORT.reason).toMatch(/usz/);
    expect(XLSX_IMPORT.reason).toMatch(/does not authorize XLSX\.read/);
    for (const name of [
      'importXlsx',
      'readXlsx',
      'parseXlsx',
      'read',
      'parse',
    ]) {
      expect(name in xlsx).toBe(false);
    }
  });
});

describe('declared XLSX expansion', () => {
  it('measures stored and deflate headers without authorizing a parse', () => {
    const inspected = inspectXlsxDeclaredExpansion(stored);
    expect(inspected).toEqual({
      entries: 1,
      declaredUncompressedBytes: 4,
      authorizesParse: false,
    });
    const deflate = buildZip([
      { name: 'xl/worksheets/sheet1.xml', data: [0], method: 8, usz: 50 },
    ]);
    expect(inspectXlsxDeclaredExpansion(deflate)).toEqual({
      entries: 1,
      declaredUncompressedBytes: 50,
      authorizesParse: false,
    });
    expect(inspectXlsxDeclaredExpansion(buildZip([]))).toEqual({
      entries: 0,
      declaredUncompressedBytes: 0,
      authorizesParse: false,
    });
    const embedded = buildZip(
      [
        {
          name: 'a.txt',
          data: [
            0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
            0, 0, 0,
          ],
        },
      ],
      [1, 2, 3, 4]
    );
    expect(
      inspectXlsxDeclaredExpansion(embedded).declaredUncompressedBytes
    ).toBe(22);
  });

  it('rejects input size, declared expansion, and archives it cannot bound', () => {
    expect(
      capture(() => inspectXlsxDeclaredExpansion(stored, { maxInputBytes: 8 }))
        .code
    ).toBe('input-bytes');
    const bomb = buildZip([
      { name: 'xl/sharedStrings.xml', data: [0], method: 8, usz: 101 },
    ]);
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(bomb, { maxExpandedBytes: 100 })
      ).message
    ).toMatch(/declared uncompressed size exceeds/);
    const pair = buildZip([
      { name: 'xl/a.xml', data: [0], method: 8, usz: 60 },
      { name: 'xl/b.xml', data: [0], method: 8, usz: 60 },
    ]);
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(pair, { maxExpandedBytes: 100 })
      ).message
    ).toMatch(/declared uncompressed size exceeds/);
    expect(
      capture(() => inspectXlsxDeclaredExpansion(Uint8Array.of(1, 2, 3)))
        .message
    ).toMatch(/end record/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([
              { name: 'xl/a.xml', data: [0], method: 8, usz: 0xffffffff },
            ])
          ).message
      )
    ).toMatch(/ZIP64/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1, 2], flags: 1 }])
          ).message
      )
    ).toMatch(/ZIP flags/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1, 2], flags: 8 }])
          ).message
      )
    ).toMatch(/ZIP flags/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1, 2], method: 12, usz: 2 }])
          ).message
      )
    ).toMatch(/compression method/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1, 2], usz: 9 }])
          ).message
      )
    ).toMatch(/stored entry sizes/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1, 2], localUsz: 4 }])
          ).message
      )
    ).toMatch(/local header disagrees/);
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildZip([{ name: '../a.xml', data: [1] }])
        )
      ).message
    ).toMatch(/not portable/);
    expect(
      capture(() => inspectXlsxDeclaredExpansion(pair, { maxZipEntries: 1 }))
        .message
    ).toMatch(/ZIP entry limit/);
    expect(
      capture(
        () =>
          inspectXlsxDeclaredExpansion(
            buildZip([{ name: 'xl/a.xml', data: [1], extra: [1, 0, 0, 0] }])
          ).message
      )
    ).toMatch(/ZIP64 extras/);
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(stored, {
          maxInputBytes: HARD_FILE_LIMITS.maxInputBytes + 1,
        })
      ).code
    ).toBe('dimensions');
  });
});

describe('typed XLSX write model', () => {
  const workbook: SheetFileWorkbook = {
    sheets: [
      {
        name: 'Data',
        cells: [
          { column: 1, row: 0, value: formula('=SUM(A1)') },
          { column: 0, row: 0, value: text('=1+1') },
          { column: 0, row: 1, value: { kind: 'number', value: -2 } },
        ],
      },
    ],
  };

  it('preserves string text and formula values as different kinds', () => {
    expect(toXlsxWriteModel(workbook).sheets[0]?.cells).toEqual([
      { column: 0, row: 0, value: text('=1+1') },
      { column: 1, row: 0, value: formula('=SUM(A1)') },
      { column: 0, row: 1, value: { kind: 'number', value: -2 } },
    ]);
    let called = false;
    expect(
      capture(() =>
        writeXlsx(
          {
            sheets: [
              {
                name: 'Data',
                cells: [{ column: 0, row: 0, value: formula('SUM') }],
              },
            ],
          },
          {
            write() {
              called = true;
              return Uint8Array.of(1);
            },
          }
        )
      ).code
    ).toBe('value');
    expect(called).toBe(false);
    const seen: unknown[] = [];
    const bytes = writeXlsx(workbook, {
      write(model) {
        seen.push(model.sheets[0]?.cells[1]?.value);
        return Uint8Array.of(9, 8);
      },
    });
    expect(bytes).toEqual(Uint8Array.of(9, 8));
    expect(seen).toEqual([formula('=SUM(A1)')]);
    expect(
      capture(() =>
        writeXlsx(
          workbook,
          { write: () => new Uint8Array(30) },
          { maxOutputBytes: 8 }
        )
      ).code
    ).toBe('output-bytes');
    expect(
      capture(() =>
        writeXlsx(workbook, {
          write: () => 'no' as unknown as Uint8Array,
        })
      ).code
    ).toBe('value');
    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            { name: 'Data', cells: [] },
            { name: 'data', cells: [] },
          ],
        })
      ).message
    ).toMatch(/duplicate sheet/);
  });
});
