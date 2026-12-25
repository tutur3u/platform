import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type CsvFieldParser,
  csvParserFromPapa,
  exportCsv,
  guardCsvText,
  HARD_FILE_LIMITS,
  importCsv,
  PAPA_PARSE,
  type PapaParseLike,
  SheetFileError,
  type SheetFileWorkbook,
} from './file-csv.ts';

const text = (value: string) => ({ kind: 'string' as const, text: value });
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

/** RFC 4180 reader used only to drive the injected parser contract. */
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

describe('CSV formula boundary', () => {
  it('keeps formula triggers as text and prefixes them on export', () => {
    expect(PAPA_PARSE).toMatchObject({
      package: 'papaparse',
      version: '5.7.0',
      license: 'MIT',
      copyright: 'Copyright (c) 2015 Matthew Holt',
    });
    expect(guardCsvText('a=b')).toBe('a=b');
    expect(guardCsvText('=1')).toBe("'=1");
    expect(guardCsvText('  =1')).toBe("'  =1");
    expect(guardCsvText('\u00a0=1')).toBe("'\u00a0=1");
    expect(guardCsvText('\ufeff+1')).toBe("'\ufeff+1");
    expect(guardCsvText('\n@cmd')).toBe("'\n@cmd");
    expect(guardCsvText('\uff1d1')).toBe("'\uff1d1");
    expect(guardCsvText('\uff20cmd')).toBe("'\uff20cmd");
    expect(guardCsvText('\t=1')).toBe("'\t=1");
    expect(guardCsvText('\r=1')).toBe("'\r=1");
    expect(guardCsvText('+1')).toBe("'+1");
    expect(guardCsvText('-1')).toBe("'-1");
    expect(guardCsvText('@cmd')).toBe("'@cmd");

    const source = book([
      cell(0, 0, text('=1+1')),
      cell(1, 0, formula('=SUM(A1)')),
      cell(0, 1, text('-2')),
      cell(1, 1, { kind: 'number', value: -2 }),
      cell(0, 2, { kind: 'boolean', value: false }),
      cell(1, 2, text('say "hi"')),
    ]);
    const formulaCell = source.sheets[0]?.cells[1];
    expect(exportCsv(source)).toBe(
      [
        '"' + "'=1+1" + '","' + "'=SUM(A1)" + '"',
        '"' + "'-2" + '","-2"',
        '"FALSE","say ' + '""' + 'hi' + '"""',
      ].join('\r\n')
    );
    expect(source.sheets[0]?.cells[1]).toBe(formulaCell);
    expect(formulaCell?.value).toEqual(formula('=SUM(A1)'));
  });

  it('bounds encoded output including punctuation and multibyte text', () => {
    const source = book([cell(0, 0, text('é')), cell(1, 0, text('x'))]);
    expect(exportCsv(source, { maxOutputBytes: 8 })).toBe('"é","x"');
    expect(capture(() => exportCsv(source, { maxOutputBytes: 7 })).code).toBe(
      'output-bytes'
    );
  });

  it('imports every field as a string, including formula-looking text', () => {
    const imported = importCsv('=1+1,"\'=SUM(A1)"\r\n"-2",x', parser);
    expect(imported.sheets).toEqual([
      {
        name: 'Sheet1',
        cells: [
          cell(0, 0, text('=1+1')),
          cell(1, 0, text("'=SUM(A1)")),
          cell(0, 1, text('-2')),
          cell(1, 1, text('x')),
        ],
      },
    ]);
    expect(
      imported.sheets[0]?.cells.some((item) => item.value.kind === 'formula')
    ).toBe(false);
  });

  it('round-trips safe text and keeps the export guard on a second pass', () => {
    const csv = exportCsv(
      book([
        cell(1, 1, text('a,b')),
        cell(0, 2, text('a\nb')),
        cell(0, 0, text('=1+1')),
      ])
    );
    const imported = importCsv(csv, parser);
    expect(imported.sheets[0]?.cells).toEqual([
      cell(0, 0, text("'=1+1")),
      cell(1, 1, text('a,b')),
      cell(0, 2, text('a\nb')),
    ]);
    expect(exportCsv(imported)).toBe(csv);
    expect(exportCsv(book([]))).toBe('');
    expect(importCsv('', parser).sheets).toEqual([
      { name: 'Sheet1', cells: [] },
    ]);
  });
});

describe('injected PapaParse', () => {
  it('forces raw strings and reports parser errors', () => {
    const seen: unknown[] = [];
    const papa: PapaParseLike = {
      parse(input, config) {
        seen.push({ input, config });
        return { data: [['=1+1', null]], errors: [] };
      },
    };
    const imported = importCsv('=1+1,', csvParserFromPapa(papa));
    expect(seen).toEqual([
      {
        input: '=1+1,',
        config: {
          header: false,
          skipEmptyLines: false,
          dynamicTyping: false,
          delimiter: ',',
        },
      },
    ]);
    expect(imported.sheets[0]?.cells).toEqual([cell(0, 0, text('=1+1'))]);

    const failing: PapaParseLike = {
      parse: () => ({ data: [], errors: [{ message: 'bad row' }] }),
    };
    expect(
      capture(() => importCsv('x', csvParserFromPapa(failing))).message
    ).toBe('bad row');
    const typed: PapaParseLike = {
      parse: () => ({ data: [[1]], errors: [] }),
    };
    expect(capture(() => importCsv('1', csvParserFromPapa(typed))).code).toBe(
      'csv-parse'
    );
  });
});

describe('CSV bounds', () => {
  it('rejects oversized, non-UTF-8, and over-limit grids before trusting fields', () => {
    let calls = 0;
    const counting: CsvFieldParser = {
      parse(value) {
        calls += 1;
        return parseCsv(value);
      },
    };
    expect(
      capture(() => importCsv('hello', counting, { maxInputBytes: 4 })).code
    ).toBe('input-bytes');
    expect(calls).toBe(0);
    expect(
      capture(() => importCsv('éé', counting, { maxInputBytes: 3 })).code
    ).toBe('input-bytes');
    expect(
      capture(() =>
        importCsv('é', counting, {
          maxInputBytes: HARD_FILE_LIMITS.maxInputBytes + 1,
        })
      ).code
    ).toBe('dimensions');
    expect(calls).toBe(0);
    expect(capture(() => importCsv('\uD800', counting)).code).toBe('csv-parse');
    expect(
      capture(() => importCsv(Uint8Array.of(0xff, 0xfe, 0x61, 0x00), counting))
        .code
    ).toBe('csv-parse');
    expect(capture(() => importCsv(Uint8Array.of(0xff), counting)).code).toBe(
      'csv-parse'
    );
    expect(calls).toBe(0);

    const bom = Uint8Array.of(0xef, 0xbb, 0xbf, 0x3d, 0x31);
    expect(importCsv(bom, counting).sheets[0]?.cells).toEqual([
      cell(0, 0, text('=1')),
    ]);
    expect(calls).toBe(1);

    expect(
      capture(() => importCsv('a\nb\nc', parser, { maxRows: 2 })).code
    ).toBe('dimensions');
    expect(
      capture(() => importCsv('a,b,c', parser, { maxColumns: 2 })).code
    ).toBe('dimensions');
    expect(capture(() => importCsv('a,b', parser, { maxCells: 1 })).code).toBe(
      'dimensions'
    );
    expect(
      capture(() => importCsv('abcd', parser, { maxCellChars: 3 })).code
    ).toBe('value');
    expect(
      capture(() =>
        importCsv('a,b,c\nd,e,f\ng,h,i', parser, { maxGridCells: 8 })
      ).message
    ).toMatch(/rectangle/);
    expect(capture(() => importCsv('a\0b', parser)).code).toBe('value');
    expect(
      capture(() =>
        exportCsv({
          sheets: [
            { name: 'One', cells: [] },
            { name: 'Two', cells: [] },
          ],
        })
      ).message
    ).toMatch(/one sheet/);
    expect(
      capture(() => exportCsv(book([cell(20, 60_000, text('x'))]))).message
    ).toMatch(/rectangle/);
    expect(
      capture(() =>
        exportCsv(book([cell(0, 0, { kind: 'number', value: Infinity })]))
      ).code
    ).toBe('value');
    expect(
      exportCsv(
        book([cell(0, 0, { kind: 'number', value: -1.5, decimals: 2 })])
      )
    ).toBe('"-1.50"');
    expect(
      capture(() =>
        exportCsv(
          book([cell(0, 0, { kind: 'number', value: 1.25, decimals: 1 })])
        )
      ).code
    ).toBe('value');
    expect(exportCsv(book([cell(0, 0, { kind: 'number', value: -0 })]))).toBe(
      '"0"'
    );
    expect(exportCsv(book([cell(0, 0, { kind: 'number', value: 1e21 })]))).toBe(
      `"${String(1e21)}"`
    );
  });
});

describe('CSV encoding properties', () => {
  it('enforces the encoded byte limit including quotes and sparse cells', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.array(fc.constantFrom('ế', '🧪', '"', ',', '\n'), {
          minLength: 1,
          maxLength: 12,
        }),
        (row, column, fragments) => {
          const workbook = book([
            cell(column, row, text('é' + fragments.join(''))),
          ]);
          const rendered = exportCsv(workbook);
          const bytes = new TextEncoder().encode(rendered).byteLength;

          expect(exportCsv(workbook, { maxOutputBytes: bytes })).toBe(rendered);
          expect(
            capture(() => exportCsv(workbook, { maxOutputBytes: bytes - 1 }))
              .code
          ).toBe('output-bytes');
        }
      ),
      { seed: 20261203, numRuns: 64 }
    );
  });

  it('accepts complete surrogate pairs and rejects a terminal high surrogate', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0xd800, max: 0xdbff }),
        fc.integer({ min: 0xdc00, max: 0xdfff }),
        (high, low) => {
          const scalar = String.fromCharCode(high, low);

          expect(importCsv('value' + scalar, parser)).toEqual(
            book([cell(0, 0, text('value' + scalar))])
          );
          expect(
            capture(() =>
              importCsv('value' + String.fromCharCode(high), parser)
            ).code
          ).toBe('csv-parse');
        }
      ),
      { seed: 20261203, numRuns: 64 }
    );
  });
});
