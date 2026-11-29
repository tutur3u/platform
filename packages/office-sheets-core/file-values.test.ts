import { describe, expect, it } from 'vitest';
import { SheetFileError } from './file-limits.js';
import type { SheetFileWorkbook } from './file-values.js';
import {
  inspectXlsxDeclaredExpansion,
  toXlsxWriteModel,
  writeXlsx,
  type XlsxWriteModel,
} from './file-xlsx.js';

const text = (value: string) => ({ kind: 'string' as const, text: value });
const num = (value: number) => ({ kind: 'number' as const, value });
const bool = (value: boolean) => ({ kind: 'boolean' as const, value });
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

function buildStoredZip(nameText: string, payload: Uint8Array): Uint8Array {
  const name = [...new TextEncoder().encode(nameText)];
  const data = [...payload];
  const local = [
    ...u32(0x04034b50),
    ...u16(20),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(data.length),
    ...u32(data.length),
    ...u16(name.length),
    ...u16(0),
    ...name,
    ...data,
  ];
  const central = [
    ...u32(0x02014b50),
    ...u16(20),
    ...u16(20),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(data.length),
    ...u32(data.length),
    ...u16(name.length),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(0),
    ...name,
  ];
  return Uint8Array.from([
    ...local,
    ...central,
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(1),
    ...u16(1),
    ...u32(central.length),
    ...u32(local.length),
    ...u16(0),
  ]);
}

function readStoredZipPayload(
  archive: Uint8Array,
  expectedName: string
): string {
  const nameLength = (archive[26] ?? 0) | ((archive[27] ?? 0) << 8);
  const extraLength = (archive[28] ?? 0) | ((archive[29] ?? 0) << 8);
  const csz =
    ((archive[18] ?? 0) |
      ((archive[19] ?? 0) << 8) |
      ((archive[20] ?? 0) << 16) |
      ((archive[21] ?? 0) << 24)) >>>
    0;
  const dataStart = 30 + nameLength + extraLength;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  expect(decoder.decode(archive.subarray(30, 30 + nameLength))).toBe(
    expectedName
  );
  return decoder.decode(archive.subarray(dataStart, dataStart + csz));
}

describe('XLSX write model round-trip and normalization', () => {
  it('round-trips multi-sheet typed values, formulas, unicode, and sparse cells through an injected ZIP writer', () => {
    const workbook: SheetFileWorkbook = {
      sheets: [
        {
          name: 'Doanh thu 🚀',
          cells: [
            { column: 3, row: 4, value: formula('=SUM(A1:A2)') },
            { column: 0, row: 0, value: text('Tiếng Việt — 東京') },
            { column: 1, row: 0, value: text('=NOT_A_FORMULA') },
            { column: 0, row: 1, value: num(-42.5) },
            { column: 2, row: 1, value: bool(true) },
            { column: 0, row: 2, value: bool(false) },
          ],
        },
        {
          name: 'Empty',
          cells: [],
        },
      ],
    };

    const bytes = writeXlsx(workbook, {
      write(model) {
        const json = new TextEncoder().encode(JSON.stringify(model));
        return buildStoredZip('xl/workbook.json', json);
      },
    });

    const inspected = inspectXlsxDeclaredExpansion(bytes);
    expect(inspected.entries).toBe(1);
    expect(inspected.authorizesParse).toBe(false);

    const decoded = JSON.parse(
      readStoredZipPayload(bytes, 'xl/workbook.json')
    ) as XlsxWriteModel;
    expect(decoded).toEqual({
      sheets: [
        {
          name: 'Doanh thu 🚀',
          cells: [
            { column: 0, row: 0, value: text('Tiếng Việt — 東京') },
            { column: 1, row: 0, value: text('=NOT_A_FORMULA') },
            { column: 0, row: 1, value: num(-42.5) },
            { column: 2, row: 1, value: bool(true) },
            { column: 0, row: 2, value: bool(false) },
            { column: 3, row: 4, value: formula('=SUM(A1:A2)') },
          ],
        },
        { name: 'Empty', cells: [] },
      ],
    });
  });

  it('rejects malformed sheet names, empty strings, duplicate addresses, and value bounds', () => {
    for (const badName of [
      '',
      ' leading',
      'trailing ',
      "'quoted'",
      'A:B',
      'A/B',
      'A\\B',
      'A?B',
      'A*B',
      'A[B]',
      'a'.repeat(32),
    ]) {
      expect(
        capture(() =>
          toXlsxWriteModel({ sheets: [{ name: badName, cells: [] }] })
        ).code
      ).toBe('value');
    }

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            { name: 'S', cells: [{ column: 0, row: 0, value: text('') }] },
          ],
        })
      ).message
    ).toMatch(/empty string/);

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            {
              name: 'S',
              cells: [
                { column: 0, row: 0, value: num(1) },
                { column: 0, row: 0, value: num(2) },
              ],
            },
          ],
        })
      ).message
    ).toMatch(/duplicate cell/);

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            { name: 'S', cells: [{ column: -1, row: 0, value: num(1) }] },
          ],
        })
      ).code
    ).toBe('dimensions');

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            {
              name: 'S',
              cells: [{ column: 0, row: 0, value: num(Number.NaN) }],
            },
          ],
        })
      ).code
    ).toBe('value');

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            { name: 'S', cells: [{ column: 0, row: 0, value: formula('=') }] },
          ],
        })
      ).code
    ).toBe('value');

    expect(
      capture(() =>
        toXlsxWriteModel({
          sheets: [
            {
              name: 'S',
              cells: [{ column: 0, row: 0, value: formula('=A1\0') }],
            },
          ],
        })
      ).code
    ).toBe('value');

    expect(
      capture(() =>
        toXlsxWriteModel(
          {
            sheets: [
              { name: 'A', cells: [] },
              { name: 'B', cells: [] },
            ],
          },
          { maxSheets: 1 }
        )
      ).code
    ).toBe('dimensions');
  });
});
