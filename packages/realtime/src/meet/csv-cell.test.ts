import { describe, expect, it } from 'vitest';
import { spreadsheetCsvCell } from './csv-cell';

describe('spreadsheetCsvCell', () => {
  it('keeps numbers numeric, as the shared csv-safe helper does', () => {
    expect(spreadsheetCsvCell(-42)).toBe('"-42"');
    expect(spreadsheetCsvCell(-0.5)).toBe('"-0.5"');
    expect(spreadsheetCsvCell(7)).toBe('"7"');
  });

  it.each([
    ['-42', `"'-42"`],
    ['=HYPERLINK("u","x")', `"'=HYPERLINK(""u"",""x"")"`],
    ['＠SUM(A1)', `"'＠SUM(A1)"`],
    ['Cơm trưa - team', '"Cơm trưa - team"'],
  ])('escapes formula text %j', (value, expected) => {
    expect(spreadsheetCsvCell(value)).toBe(expected);
  });
});
