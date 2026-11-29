import { describe, expect, it } from 'vitest';
import {
  escapeSpreadsheetFormula,
  escapeSpreadsheetMatrix,
  escapeSpreadsheetRows,
  isSpreadsheetFormula,
  matrixToSafeCsv,
  normalizeSpreadsheetCell,
  objectRowsToSafeCsv,
  safeCsvField,
} from '../csv-safe';

describe('isSpreadsheetFormula', () => {
  it.each([
    '=HYPERLINK("https://attacker.example","x")',
    '+1+cmd|calc',
    '-2+3',
    '@SUM(A1:A9)',
    '\t=1+1',
    '\r=1+1',
    '=WEBSERVICE("https://attacker.example")\nlunch',
    '   =1+1',
    '​=1+1',
  ])('flags %j', (value) => {
    expect(isSpreadsheetFormula(value)).toBe(true);
  });

  it.each(['Nguyễn Văn A', 'a=b', 'Cơm trưa - team', '', '2024-01-01'])(
    'keeps %j',
    (value) => {
      expect(isSpreadsheetFormula(value)).toBe(false);
    }
  );
});

describe('leading invisible characters and full-width triggers', () => {
  it.each([
    [' =1+1', 'leading space'],
    ['\u00a0=1+1', 'NBSP'],
    ['\ufeff=1+1', 'BOM'],
    ['\n=1+1', 'leading LF'],
    ['\r\n@SUM(A1)', 'leading CRLF'],
    ['\nnext line', 'LF trigger'],
    ['\uff1d1+1', 'full-width equals'],
    ['\uff0bcmd', 'full-width plus'],
    ['\uff0d1', 'full-width minus'],
    ['\uff20SUM(A1)', 'full-width at'],
    [' \u00a0\ufeff\uff1dHYPERLINK("x")', 'stacked prefixes'],
  ])('escapes %j (%s)', (value) => {
    expect(isSpreadsheetFormula(value)).toBe(true);
    expect(escapeSpreadsheetFormula(value)).toBe(`'${value}`);
  });

  it('quotes an escaped full-width formula in CSV and keeps numbers numeric', () => {
    expect(
      matrixToSafeCsv([['\uff1dcmd', ' \u00a0plain', -3, 'Cơm - trưa']])
    ).toBe(`"'\uff1dcmd"," \u00a0plain",-3,Cơm - trưa`);
  });
});

describe('escapeSpreadsheetFormula', () => {
  it('escapes formula strings and leaves other values typed', () => {
    expect(escapeSpreadsheetFormula('=1+1')).toBe("'=1+1");
    expect(escapeSpreadsheetFormula('-5')).toBe("'-5");
    expect(escapeSpreadsheetFormula(-5)).toBe(-5);
    expect(escapeSpreadsheetFormula(null)).toBeNull();
    expect(escapeSpreadsheetFormula(true)).toBe(true);
    expect(escapeSpreadsheetFormula('plain')).toBe('plain');
  });

  it('escapes sheet matrices and object rows, header keys included', () => {
    expect(escapeSpreadsheetMatrix([['=a', -1, 'b']])).toEqual([
      ["'=a", -1, 'b'],
    ]);
    expect(escapeSpreadsheetRows([{ '@col': '+x', amount: -2 }])).toEqual([
      { "'@col": "'+x", amount: -2 },
    ]);
  });
});

describe('CSV serialization', () => {
  it('quotes escaped formulas, including multi-line ones', () => {
    expect(safeCsvField('=HYPERLINK("u","x")')).toBe(
      `"'=HYPERLINK(""u"",""x"")"`
    );
    expect(safeCsvField('=1+1\nlunch')).toBe(`"'=1+1\nlunch"`);
  });

  it('keeps numbers numeric and plain text unchanged', () => {
    expect(safeCsvField(-50_000)).toBe('-50000');
    expect(safeCsvField(1234.56)).toBe('1234.56');
    expect(safeCsvField('Cơm trưa - team')).toBe('Cơm trưa - team');
    expect(safeCsvField(null)).toBe('');
    expect(safeCsvField(undefined)).toBe('');
  });

  it('quotes delimiters, quotes, line breaks and edge spaces', () => {
    expect(safeCsvField('a,b')).toBe('"a,b"');
    expect(safeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(safeCsvField('a\nb')).toBe('"a\nb"');
    expect(safeCsvField(' padded')).toBe('" padded"');
    expect(safeCsvField('x', { quoteAll: true })).toBe('"x"');
  });

  it('writes dates as ISO timestamps', () => {
    expect(safeCsvField(new Date('2024-05-06T07:08:09.010Z'))).toBe(
      '2024-05-06T07:08:09.010Z'
    );
    expect(safeCsvField(new Date('invalid'))).toBe('');
  });

  it('serializes matrices with CRLF records', () => {
    expect(
      matrixToSafeCsv([
        ['name', 'amount'],
        ['@evil', -1],
      ])
    ).toBe(`name,amount\r\n"'@evil",-1`);
  });

  it('serializes object rows with a header from the first row', () => {
    expect(
      objectRowsToSafeCsv([
        { amount: -50_000, description: '=cmd', tags: null },
        { amount: 2, description: 'ok', tags: 'a' },
      ])
    ).toBe(`amount,description,tags\r\n-50000,"'=cmd",\r\n2,ok,a`);
    expect(objectRowsToSafeCsv([])).toBe('');
    expect(
      objectRowsToSafeCsv([{ '=Header': 'x' }], { columns: ['=Header'] })
    ).toBe(`"'=Header"\r\nx`);
  });
});

describe('array and object cells', () => {
  const formulaObject = { f: 'HYPERLINK("https://attacker.example")' };

  it('normalizes arrays by flattening and joining with ", "', () => {
    expect(normalizeSpreadsheetCell(['=HYPERLINK("u")', 'b'])).toBe(
      '=HYPERLINK("u"), b'
    );
    expect(
      normalizeSpreadsheetCell([
        ['a', ['b', null]],
        undefined,
        new Date('2024-05-06T07:08:09.010Z'),
        { t: 'n', v: 1 },
        -1,
      ])
    ).toBe('a, b, , , 2024-05-06T07:08:09.010Z, {"t":"n","v":1}, -1');
    expect(normalizeSpreadsheetCell([])).toBe('');
  });

  it('normalizes objects to JSON text, with a tag when JSON fails', () => {
    expect(normalizeSpreadsheetCell(formulaObject)).toBe(
      '{"f":"HYPERLINK(\\"https://attacker.example\\")"}'
    );
    expect(normalizeSpreadsheetCell({ t: 'n', v: 1 })).toBe('{"t":"n","v":1}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(normalizeSpreadsheetCell(circular)).toBe('[object Object]');
  });

  it('keeps scalar cells as the same values', () => {
    const date = new Date('2024-05-06T07:08:09.010Z');
    for (const value of [
      '=x',
      'plain',
      -5,
      0,
      true,
      2n,
      date,
      null,
      undefined,
    ]) {
      expect(normalizeSpreadsheetCell(value)).toBe(value);
    }
  });

  it('escapes formula-leading arrays and objects as text', () => {
    expect(escapeSpreadsheetFormula(['=HYPERLINK("u")', 'b'])).toBe(
      `'=HYPERLINK("u"), b`
    );
    expect(escapeSpreadsheetFormula([['-1+cmd'], ['x']])).toBe(`'-1+cmd, x`);
    expect(escapeSpreadsheetFormula(formulaObject)).toBe(
      '{"f":"HYPERLINK(\\"https://attacker.example\\")"}'
    );
  });

  it('never returns arrays or objects from the sheet builders', () => {
    const cells = [['=a', 'b'], [['@c'], 'd'], formulaObject, { t: 'n', v: 1 }];
    const [matrixRow] = escapeSpreadsheetMatrix([cells]);
    expect(matrixRow).toEqual([
      "'=a, b",
      "'@c, d",
      '{"f":"HYPERLINK(\\"https://attacker.example\\")"}',
      '{"t":"n","v":1}',
    ]);
    const [objectRow] = escapeSpreadsheetRows([
      { a: cells[0], b: cells[1], c: cells[2], d: cells[3] },
    ]);
    expect(Object.values(objectRow ?? {})).toEqual(matrixRow);
    for (const value of [
      ...(matrixRow ?? []),
      ...Object.values(objectRow ?? {}),
    ]) {
      expect(typeof value).toBe('string');
    }
  });

  it('writes arrays and objects as quoted escaped CSV text', () => {
    expect(
      matrixToSafeCsv([
        [
          ['=HYPERLINK("u")', 'b'],
          [['x', 'y'], 'z'],
          formulaObject,
          { t: 'n', v: 1 },
        ],
      ])
    ).toBe(
      [
        `"'=HYPERLINK(""u""), b"`,
        '"x, y, z"',
        '"{""f"":""HYPERLINK(\\""https://attacker.example\\"")""}"',
        '"{""t"":""n"",""v"":1}"',
      ].join(',')
    );
    expect(safeCsvField(['plain'])).toBe('plain');
  });
});
