import { describe, expect, it } from 'vitest';
import { calculateFormulas, type SheetInputCell } from './formula.js';

describe('Univer formula adapter', () => {
  it('recalculates local and cross-sheet references and preserves source', async () => {
    const source = "=SUM('Sales Data'!$A$1:A2)*2";
    const results = await calculateFormulas([
      {
        name: 'Totals',
        cells: [
          { kind: 'formula', row: 0, column: 0, source },
          { kind: 'formula', row: 1, column: 0, source: '=A1>10' },
          { kind: 'formula', row: 2, column: 0, source: '=1/0' },
          { kind: 'formula', row: 3, column: 0, source: '=IFERROR(A3,42)' },
          { kind: 'formula', row: 4, column: 0, source: '=A5' },
          { kind: 'formula', row: 5, column: 0, source: '="WEBSERVICE(A1)"' },
        ],
      },
      {
        name: 'Sales Data',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 2 },
          { kind: 'formula', row: 1, column: 0, source: '=A1+3' },
        ],
      },
    ]);

    expect(results[0]).toEqual({
      sheet: 'Totals',
      row: 0,
      column: 0,
      source,
      value: 14,
    });
    expect(results.map(({ value }) => value)).toEqual([
      14,
      true,
      '#DIV/0!',
      42,
      0,
      'WEBSERVICE(A1)',
      5,
    ]);
  }, 10_000);

  it.each([
    '=IF(FALSE,WEBSERVICE("https://example.com"),0)',
    '=_xlfn.WEBSERVICE("https://example.com")',
    '=INDIRECT("A1")',
    "='[Foreign.xlsx]Sheet'!A1",
    '=SUM(A:A)',
    '=SUM(A1:BL1024)',
    '=A1025',
    '=' + '1+'.repeat(256) + '1',
  ])('rejects unsupported or oversized input %s', async (source) => {
    await expect(
      calculateFormulas([
        {
          name: 'Sheet1',
          cells: [{ kind: 'formula', row: 0, column: 0, source }],
        },
      ])
    ).rejects.toThrow(RangeError);
  });

  it('rejects duplicate coordinates', async () => {
    const cell: SheetInputCell = { kind: 'value', row: 0, column: 0, value: 1 };
    await expect(
      calculateFormulas([
        {
          name: 'Sheet1',
          cells: [cell, cell],
        },
      ])
    ).rejects.toThrow('Duplicate cell address');
  });
});
