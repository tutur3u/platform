import { describe, expect, it } from 'vitest';
import {
  CIRCULAR_REFERENCE_ERROR,
  calculateFormulas,
  FORMULA_LIMITS,
  type FormulaSheet,
} from './formula.js';

describe('formula circular references and recovery', () => {
  it('flags direct 2-cell cycles with #CIRC! and recovers when the cycle is broken', async () => {
    const cyclic: FormulaSheet[] = [
      {
        name: 'Sheet1',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'formula', row: 0, column: 1, source: '=A1+1' },
          { kind: 'formula', row: 0, column: 2, source: '=A1*3' },
        ],
      },
    ];

    const cyclicResults = await calculateFormulas(cyclic);
    expect(
      cyclicResults.map(({ row, column, value, error }) => [
        row,
        column,
        value,
        error,
      ])
    ).toEqual([
      [0, 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 1, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 2, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
    ]);

    const broken: FormulaSheet[] = [
      {
        name: 'Sheet1',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'value', row: 0, column: 1, value: 10 },
          { kind: 'formula', row: 0, column: 2, source: '=A1*3' },
        ],
      },
    ];

    const recovered = await calculateFormulas(broken);
    expect(recovered).toEqual([
      { sheet: 'Sheet1', row: 0, column: 0, source: '=B1+1', value: 11 },
      { sheet: 'Sheet1', row: 0, column: 2, source: '=A1*3', value: 33 },
    ]);
  }, 15_000);

  it('flags indirect multi-hop cycles while keeping unrelated formulas intact, then recovers', async () => {
    const indirectCycle: FormulaSheet[] = [
      {
        name: 'Chain',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'formula', row: 0, column: 1, source: '=C1+2' },
          { kind: 'formula', row: 0, column: 2, source: '=A1+3' },
          { kind: 'formula', row: 0, column: 3, source: '=C1*2' },
          { kind: 'formula', row: 0, column: 4, source: '=IFERROR(D1,99)' },
          { kind: 'formula', row: 0, column: 5, source: '=10+5' },
        ],
      },
    ];

    const failed = await calculateFormulas(indirectCycle);
    expect(
      failed.map(({ column, value, error }) => [column, value, error])
    ).toEqual([
      [0, '#CIRC!', '#CIRC!'],
      [1, '#CIRC!', '#CIRC!'],
      [2, '#CIRC!', '#CIRC!'],
      [3, '#CIRC!', '#CIRC!'],
      [4, 99, undefined],
      [5, 15, undefined],
    ]);

    const brokenChain: FormulaSheet[] = [
      {
        name: 'Chain',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'formula', row: 0, column: 1, source: '=C1+2' },
          { kind: 'formula', row: 0, column: 2, source: '=100' },
          { kind: 'formula', row: 0, column: 3, source: '=C1*2' },
          { kind: 'formula', row: 0, column: 4, source: '=IFERROR(D1,99)' },
          { kind: 'formula', row: 0, column: 5, source: '=10+5' },
        ],
      },
    ];

    const recovered = await calculateFormulas(brokenChain);
    expect(
      recovered.map(({ column, value, error }) => [column, value, error])
    ).toEqual([
      [0, 103, undefined],
      [1, 102, undefined],
      [2, 100, undefined],
      [3, 200, undefined],
      [4, 200, undefined],
      [5, 15, undefined],
    ]);
  }, 15_000);

  it('recovers cross-sheet formulas once a mutual cycle is broken', async () => {
    const recovered = await calculateFormulas([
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
        cells: [
          { kind: 'value', row: 0, column: 0, value: 4 },
          { kind: 'value', row: 1, column: 0, value: 6 },
        ],
      },
    ]);

    expect(recovered).toEqual([
      {
        sheet: 'Totals',
        row: 0,
        column: 0,
        source: "=SUM('Sales Data'!A1:A2)",
        value: 10,
      },
    ]);
  }, 10_000);

  it('recovers from direct self-reference and range self-reference cycles once broken', async () => {
    const cyclic = await calculateFormulas([
      {
        name: 'Self',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=$A$1' },
          { kind: 'formula', row: 0, column: 1, source: '=A1+5' },
          { kind: 'formula', row: 1, column: 0, source: '=SUM(A1:A2)' },
        ],
      },
    ]);
    expect(cyclic.map(({ value, error }) => [value, error])).toEqual([
      [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
    ]);

    const recovered = await calculateFormulas([
      {
        name: 'Self',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 10 },
          { kind: 'formula', row: 0, column: 1, source: '=A1+5' },
          { kind: 'formula', row: 1, column: 0, source: '=SUM(A1:A1)' },
        ],
      },
    ]);
    expect(recovered.map(({ value, error }) => [value, error])).toEqual([
      [15, undefined],
      [10, undefined],
    ]);
  }, 15_000);

  it('propagates cross-sheet #CIRC! errors into a third sheet, contains via IFERROR, and recovers', async () => {
    const cyclic = await calculateFormulas([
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
        cells: [
          { kind: 'value', row: 0, column: 0, value: 4 },
          { kind: 'formula', row: 1, column: 0, source: '=Totals!A1' },
        ],
      },
      {
        name: 'Summary',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=Totals!A1*2' },
          { kind: 'formula', row: 0, column: 1, source: '=IFERROR(A1,-1)' },
        ],
      },
    ]);

    expect(
      cyclic.map(({ sheet, column, value, error }) => [
        sheet,
        column,
        value,
        error,
      ])
    ).toEqual([
      ['Totals', 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      ['Sales Data', 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      ['Summary', 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      ['Summary', 1, -1, undefined],
    ]);

    const recovered = await calculateFormulas([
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
        cells: [
          { kind: 'value', row: 0, column: 0, value: 4 },
          { kind: 'value', row: 1, column: 0, value: 6 },
        ],
      },
      {
        name: 'Summary',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=Totals!A1*2' },
          { kind: 'formula', row: 0, column: 1, source: '=IFERROR(A1,-1)' },
        ],
      },
    ]);

    expect(
      recovered.map(({ sheet, column, value, error }) => [
        sheet,
        column,
        value,
        error,
      ])
    ).toEqual([
      ['Totals', 0, 10, undefined],
      ['Summary', 0, 20, undefined],
      ['Summary', 1, 20, undefined],
    ]);
  }, 15_000);

  it('propagates #CIRC! across multi-hop dependents, handles disjoint cycles, and keeps literal #CYCLE! values as text', async () => {
    const multiHop = await calculateFormulas([
      {
        name: 'Propagate',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'formula', row: 0, column: 1, source: '=A1+1' },
          { kind: 'formula', row: 0, column: 2, source: '=A1*2' },
          { kind: 'formula', row: 0, column: 3, source: '=C1+3' },
          { kind: 'formula', row: 0, column: 4, source: '=MIN(A1,10)' },
          { kind: 'formula', row: 0, column: 5, source: '=MAX(A1,10)' },
          { kind: 'formula', row: 0, column: 6, source: '=ABS(A1)' },
          { kind: 'formula', row: 0, column: 7, source: '=COUNT(A1,10)' },
          { kind: 'formula', row: 0, column: 8, source: '=IF(TRUE,7,A1)' },
          { kind: 'value', row: 1, column: 0, value: '#CYCLE!' },
          { kind: 'formula', row: 1, column: 1, source: '=A2' },
          { kind: 'formula', row: 1, column: 2, source: '=IFERROR(B2,99)' },
        ],
      },
    ]);

    expect(
      multiHop.map(({ row, column, value, error }) => [
        row,
        column,
        value,
        error,
      ])
    ).toEqual([
      [0, 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 1, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 2, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 3, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 4, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 5, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 6, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [0, 7, 1, undefined],
      [0, 8, 7, undefined],
      [1, 1, '#CYCLE!', undefined],
      [1, 2, '#CYCLE!', undefined],
    ]);

    // Breaking one of two disjoint cycles lets that component recover while the other stays #CIRC!.
    const partialRecovery = await calculateFormulas([
      {
        name: 'Disjoint',
        cells: [
          { kind: 'formula', row: 0, column: 0, source: '=B1+1' },
          { kind: 'value', row: 0, column: 1, value: 5 },
          { kind: 'formula', row: 1, column: 0, source: '=B2+1' },
          { kind: 'formula', row: 1, column: 1, source: '=A2+1' },
        ],
      },
    ]);

    expect(
      partialRecovery.map(({ row, column, value, error }) => [
        row,
        column,
        value,
        error,
      ])
    ).toEqual([
      [0, 0, 6, undefined],
      [1, 0, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
      [1, 1, CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
    ]);
  }, 15_000);
});

describe('formula error values and allowlisted functions', () => {
  it('produces standard spreadsheet error codes and propagates them until caught', async () => {
    const results = await calculateFormulas([
      {
        name: 'Errors',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 0 },
          { kind: 'value', row: 1, column: 0, value: 'not-a-number' },
          { kind: 'formula', row: 0, column: 1, source: '=10/A1' },
          { kind: 'formula', row: 1, column: 1, source: '=AVERAGE(C1:C3)' },
          { kind: 'formula', row: 2, column: 1, source: '=A2+1' },
          { kind: 'formula', row: 3, column: 1, source: '=ABS(A2)' },
          { kind: 'formula', row: 4, column: 1, source: '=B1+5' },
          { kind: 'formula', row: 5, column: 1, source: '=IFERROR(B3,-1)' },
        ],
      },
    ]);

    expect(results.map(({ value, error }) => [value, error])).toEqual([
      ['#DIV/0!', undefined],
      ['#DIV/0!', undefined],
      ['#VALUE!', undefined],
      ['#VALUE!', undefined],
      ['#DIV/0!', undefined],
      [-1, undefined],
    ]);
  }, 10_000);

  it('evaluates allowlisted math, aggregation, and boolean functions accurately', async () => {
    const results = await calculateFormulas([
      {
        name: 'Functions',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 10 },
          { kind: 'value', row: 1, column: 0, value: 20 },
          { kind: 'value', row: 2, column: 0, value: 'label' },
          { kind: 'value', row: 3, column: 0, value: true },
          { kind: 'formula', row: 0, column: 1, source: '=ABS(-7.5)' },
          { kind: 'formula', row: 1, column: 1, source: '=ROUND(3.14159,2)' },
          { kind: 'formula', row: 2, column: 1, source: '=AVERAGE(A1:A2)' },
          { kind: 'formula', row: 3, column: 1, source: '=COUNT(A1:A4)' },
          { kind: 'formula', row: 4, column: 1, source: '=COUNTA(A1:A4)' },
          { kind: 'formula', row: 5, column: 1, source: '=MIN(A1:A2)' },
          { kind: 'formula', row: 6, column: 1, source: '=MAX(A1:A2)' },
          { kind: 'formula', row: 7, column: 1, source: '=AND(A4,A1<A2)' },
          { kind: 'formula', row: 8, column: 1, source: '=OR(FALSE,A1>A2)' },
          { kind: 'formula', row: 9, column: 1, source: '=NOT(A4)' },
          {
            kind: 'formula',
            row: 10,
            column: 1,
            source: '=IF(A1<A2,"ok","no")',
          },
        ],
      },
    ]);

    expect(results.map(({ value }) => value)).toEqual([
      7.5,
      3.14,
      15,
      2,
      4,
      10,
      20,
      true,
      false,
      false,
      'ok',
    ]);
  }, 10_000);

  it('returns an empty list when a workbook has no formulas and rejects invalid workbook bounds', async () => {
    expect(
      await calculateFormulas([
        {
          name: 'ValuesOnly',
          cells: [{ kind: 'value', row: 0, column: 0, value: 'hello' }],
        },
      ])
    ).toEqual([]);

    await expect(calculateFormulas([])).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        { name: 'Dup', cells: [] },
        { name: 'dup', cells: [] },
      ])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([{ name: ' Bad ', cells: [] }])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        {
          name: 'Bounds',
          cells: [{ kind: 'value', row: -1, column: 0, value: 1 }],
        },
      ])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        {
          name: 'Bounds',
          cells: [
            {
              kind: 'value',
              row: 0,
              column: FORMULA_LIMITS.columns,
              value: 1,
            },
          ],
        },
      ])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        {
          name: 'Bounds',
          cells: [
            {
              kind: 'value',
              row: 0,
              column: 0,
              value: Number.POSITIVE_INFINITY,
            },
          ],
        },
      ])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        {
          name: 'Bounds',
          cells: [
            {
              kind: 'value',
              row: 0,
              column: 0,
              value: 'x'.repeat(FORMULA_LIMITS.textLength + 1),
            },
          ],
        },
      ])
    ).rejects.toThrow(RangeError);
    await expect(
      calculateFormulas([
        {
          name: 'Bounds',
          cells: [{ kind: 'formula', row: 0, column: 0, source: '=   ' }],
        },
      ])
    ).rejects.toThrow(RangeError);
  });
});
