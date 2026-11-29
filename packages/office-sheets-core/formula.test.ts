import { describe, expect, it } from 'vitest';
import { calculateFormulas, type SheetInputCell } from './formula.ts';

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
          { kind: 'formula', row: 4, column: 0, source: '=B5' },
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

  it('reports self and range cycles and preserves error handling', async () => {
    const results = await calculateFormulas([
      {
        name: 'Sheet1',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=$A$1' },
          { kind: 'formula', row: 1, column: 0, source: '=SUM(A1:A2)' },
          { kind: 'formula', row: 2, column: 0, source: '=A1+1' },
          { kind: 'formula', row: 3, column: 0, source: '=IFERROR(A3,42)' },
          { kind: 'formula', row: 4, column: 0, source: '=SUM(A1:A3)' },
          { kind: 'formula', row: 5, column: 0, source: '="#CIRC!"' },
          { kind: 'formula', row: 6, column: 0, source: '="#CYCLE!"' },
          { kind: 'formula', row: 7, column: 0, source: '=IFERROR(A7,42)' },
        ],
      },
    ]);

    expect(results.map(({ value, error }) => [value, error])).toEqual([
      ['#CIRC!', '#CIRC!'],
      ['#CIRC!', '#CIRC!'],
      ['#CIRC!', '#CIRC!'],
      [42, undefined],
      ['#CIRC!', '#CIRC!'],
      ['#CIRC!', undefined],
      ['#CYCLE!', undefined],
      ['#CYCLE!', undefined],
    ]);
    expect(results[0]).toMatchObject({ source: '=$A$1' });
  }, 15_000);

  it('reports mutual cycles across sheets', async () => {
    const results = await calculateFormulas([
      {
        name: 'Totals',
        cells: [
          {
            kind: 'formula',
            row: 0,
            column: 0,
            source: "=SUM('Sales Data'!A1:A2)",
          },
        ],
      },
      {
        name: 'Sales Data',
        cells: [{ kind: 'formula', row: 1, column: 0, source: '=Totals!A1' }],
      },
    ]);
    expect(
      results.map(({ sheet, row, value, error }) => [sheet, row, value, error])
    ).toEqual([
      ['Totals', 0, '#CIRC!', '#CIRC!'],
      ['Sales Data', 1, '#CIRC!', '#CIRC!'],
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

  it('calculates local references in a localized worksheet', async () => {
    const results = await calculateFormulas([
      {
        name: 'Trang tính 1',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 7 },
          { kind: 'formula', row: 0, column: 1, source: '=A1*2' },
        ],
      },
    ]);

    expect(results).toEqual([
      { sheet: 'Trang tính 1', row: 0, column: 1, source: '=A1*2', value: 14 },
    ]);
  }, 10_000);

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

  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects %s as a row or column without changing Object.prototype',
    async (key) => {
      const prototype = Object.getOwnPropertyDescriptors(Object.prototype);
      const coordinate = key as unknown as number;
      for (const [row, column] of [
        [coordinate, 0],
        [0, coordinate],
      ] as const) {
        await expect(
          calculateFormulas([
            {
              name: 'Sheet1',
              cells: [{ kind: 'value', row, column, value: 1 }],
            },
          ])
        ).rejects.toThrow('Cell exceeds sheet bounds');
      }
      expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(
        prototype
      );
    }
  );

  it('ignores inherited entries at valid row and column coordinates', async () => {
    const sheets = [
      {
        name: 'Sheet1',
        cells: [{ kind: 'value', row: 17, column: 17, value: 1 }],
      },
    ] as const;

    Object.defineProperty(Object.prototype, '17', {
      configurable: true,
      get() {
        throw new Error('Read an inherited cell entry');
      },
    });
    let result: ReturnType<typeof calculateFormulas>;
    try {
      // Snapshot preparation runs synchronously before formula evaluation.
      result = calculateFormulas(sheets);
    } finally {
      Reflect.deleteProperty(Object.prototype, '17');
    }
    await expect(result).resolves.toEqual([]);
  });
});
