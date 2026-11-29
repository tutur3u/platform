import { describe, expect, it } from 'vitest';
import {
  escapeSpreadsheetFormula,
  escapeSpreadsheetMatrix,
  escapeSpreadsheetRows,
  isSpreadsheetFormula,
  matrixToSafeCsv,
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
