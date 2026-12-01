import { describe, expect, it } from 'vitest';
import {
  type CsvFieldParser,
  csvParserFromPapa,
  exportCsv,
  importCsv,
  type PapaParseLike,
  SheetFileError,
  type SheetFileWorkbook,
} from './file-csv.js';

const text = (value: string) => ({ kind: 'string' as const, text: value });
const num = (value: number) => ({ kind: 'number' as const, value });
const bool = (value: boolean) => ({ kind: 'boolean' as const, value });
const formula = (value: string) => ({
  kind: 'formula' as const,
  formula: value,
});
const cell = (
  column: number,
  row: number,
  value: SheetFileWorkbook['sheets'][number]['cells'][number]['value']
) => ({ column, row, value });
const book = (
  cells: SheetFileWorkbook['sheets'][number]['cells'],
  name = 'Sheet1'
): SheetFileWorkbook => ({ sheets: [{ name, cells }] });

function capture(run: () => unknown): SheetFileError {
  try {
    run();
  } catch (error) {
    if (error instanceof SheetFileError) return error;
    throw error;
  }
  throw new Error('expected SheetFileError');
}

function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? '';
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  if (quoted) throw new Error('unclosed quote');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const parser: CsvFieldParser = { parse: parseCsv };

describe('CSV round-trip fidelity', () => {
  it('preserves unicode scripts, combining marks, and supplementary emoji across text and UTF-8 bytes', () => {
    const vietnamese = 'Báo cáo tài chính — Tháng 11';
    const cjk = '東京の売上データ';
    const emoji = 'Launch 🚀 👩🏽‍💻';
    const rtl = 'مرحبا بالعالم';
    const combining = 'e\u0301 + n\u0303';

    const source = book([
      cell(0, 0, text(vietnamese)),
      cell(1, 0, text(cjk)),
      cell(0, 1, text(emoji)),
      cell(1, 1, text(rtl)),
      cell(2, 1, text(combining)),
    ]);

    const csv = exportCsv(source);
    const fromText = importCsv(csv, parser);
    const encoded = new TextEncoder().encode(csv);
    const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, ...encoded]);
    const fromBytes = importCsv(withBom, parser);

    const expected = [
      cell(0, 0, text(vietnamese)),
      cell(1, 0, text(cjk)),
      cell(0, 1, text(emoji)),
      cell(1, 1, text(rtl)),
      cell(2, 1, text(combining)),
    ];
    expect(fromText.sheets[0]?.cells).toEqual(expected);
    expect(fromBytes.sheets[0]?.cells).toEqual(expected);
    expect(exportCsv(fromBytes)).toBe(csv);
  });

  it('preserves sparse coordinates and empty gaps across export and import', () => {
    const source = book([
      cell(3, 4, text('bottom-right')),
      cell(0, 0, text('origin')),
      cell(2, 0, num(42)),
      cell(1, 2, bool(true)),
    ]);

    const csv = exportCsv(source);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe('"origin","","42",""');
    expect(lines[1]).toBe('"","","",""');
    expect(lines[2]).toBe('"","TRUE","",""');
    expect(lines[3]).toBe('"","","",""');
    expect(lines[4]).toBe('"","","","bottom-right"');

    const imported = importCsv(csv, parser);
    expect(imported.sheets).toEqual([
      {
        name: 'Sheet1',
        cells: [
          cell(0, 0, text('origin')),
          cell(2, 0, text('42')),
          cell(1, 2, text('TRUE')),
          cell(3, 4, text('bottom-right')),
        ],
      },
    ]);
    expect(exportCsv(imported)).toBe(csv);
  });

  it('preserves leading empty rows and columns when only an offset cell is populated', () => {
    const source = book([cell(2, 3, text('offset'))]);
    const csv = exportCsv(source);
    expect(csv.split('\r\n')).toEqual([
      '"","",""',
      '"","",""',
      '"","",""',
      '"","","offset"',
    ]);
    expect(importCsv(csv, parser).sheets[0]?.cells).toEqual([
      cell(2, 3, text('offset')),
    ]);
  });

  it('exports typed values and formulas safely and round-trips without executing formulas', () => {
    const source = book([
      cell(0, 0, num(0)),
      cell(1, 0, num(-12.75)),
      cell(2, 0, num(Number.MAX_SAFE_INTEGER)),
      cell(0, 1, bool(true)),
      cell(1, 1, bool(false)),
      cell(2, 1, formula('=SUM(A1:C1)')),
      cell(0, 2, text('quote "here", comma\r\nline2')),
      cell(1, 2, text('  +cmd')),
      cell(2, 2, text(' \f\t=1')),
    ]);

    const csv = exportCsv(source);
    const imported = importCsv(csv, parser);

    expect(imported.sheets[0]?.cells).toEqual([
      cell(0, 0, text('0')),
      cell(1, 0, text('-12.75')),
      cell(2, 0, text(String(Number.MAX_SAFE_INTEGER))),
      cell(0, 1, text('TRUE')),
      cell(1, 1, text('FALSE')),
      cell(2, 1, text("'=SUM(A1:C1)")),
      cell(0, 2, text('quote "here", comma\r\nline2')),
      cell(1, 2, text("'  +cmd")),
      cell(2, 2, text("' \f\t=1")),
    ]);
    expect(
      imported.sheets[0]?.cells.every((entry) => entry.value.kind === 'string')
    ).toBe(true);
    // Negative numbers export unquoted as numeric text, so re-importing them as
    // string cells adds the formula-trigger guard on a subsequent export.
    const secondExport = exportCsv(imported);
    expect(importCsv(secondExport, parser).sheets[0]?.cells[1]).toEqual(
      cell(1, 0, text("'-12.75"))
    );
  });

  it('rejects non-UTF-8 inputs, lone trailing surrogates, and invalid parser return shapes', () => {
    expect(
      capture(() => importCsv(123 as unknown as Uint8Array, parser)).code
    ).toBe('csv-parse');
    expect(capture(() => importCsv('ok\uDC00', parser)).code).toBe('csv-parse');
    expect(
      capture(() => importCsv(Uint8Array.of(0xfe, 0xff, 0x00, 0x61), parser))
        .code
    ).toBe('csv-parse');

    const nonArray: PapaParseLike = {
      parse: () => ({ data: 'not-rows', errors: [] }),
    };
    expect(
      capture(() => importCsv('a', csvParserFromPapa(nonArray))).code
    ).toBe('csv-parse');

    const badRow: PapaParseLike = {
      parse: () => ({ data: ['not-row'], errors: [] }),
    };
    expect(capture(() => importCsv('a', csvParserFromPapa(badRow))).code).toBe(
      'csv-parse'
    );

    const throwingParser: CsvFieldParser = {
      parse() {
        throw new Error('broken quote');
      },
    };
    const thrown = capture(() => importCsv('"', throwingParser));
    expect(thrown.code).toBe('csv-parse');
    expect(thrown.message).toBe('broken quote');

    const withUndefined: PapaParseLike = {
      parse: () => ({ data: [[undefined, 'kept']], errors: [] }),
    };
    expect(
      importCsv(',kept', csvParserFromPapa(withUndefined)).sheets[0]?.cells
    ).toEqual([cell(1, 0, text('kept'))]);
  });

  it('preserves ISO dates, Excel date serials, quoting edge cases, and Unicode formula triggers', () => {
    const source = book([
      cell(0, 0, text('2026-12-01')),
      cell(1, 0, text('2026-12-01T17:35:00Z')),
      cell(2, 0, num(46357)),
      cell(3, 0, num(46357.5)),
      cell(0, 1, text('"quoted"')),
      cell(1, 1, text('""')),
      cell(2, 1, text('line1\rline2')),
      cell(3, 1, text('   ')),
      cell(0, 2, text('\t')),
      cell(1, 2, text('\uff0b1')),
      cell(2, 2, text('\uff0d1')),
      cell(3, 2, text('\u200b=1')),
    ]);

    const csv = exportCsv(source);
    const imported = importCsv(csv, parser);

    expect(imported.sheets[0]?.cells).toEqual([
      cell(0, 0, text('2026-12-01')),
      cell(1, 0, text('2026-12-01T17:35:00Z')),
      cell(2, 0, text('46357')),
      cell(3, 0, text('46357.5')),
      cell(0, 1, text('"quoted"')),
      cell(1, 1, text('""')),
      cell(2, 1, text('line1\rline2')),
      cell(3, 1, text('   ')),
      cell(0, 2, text("'\t")),
      cell(1, 2, text("'\uff0b1")),
      cell(2, 2, text("'\uff0d1")),
      cell(3, 2, text("'\u200b=1")),
    ]);
    expect(exportCsv(imported)).toBe(csv);
  });
});
