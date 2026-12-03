import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CIRCULAR_REFERENCE_ERROR,
  calculateFormulas,
  type SheetInputCell,
} from './formula.ts';

describe('AVERAGE over a circular reference', () => {
  it('returns #CIRC! for a range that includes a circular cell', async () => {
    const results = await calculateFormulas([
      {
        name: 'Sheet1',
        cells: [
          { kind: 'value', row: 0, column: 0, value: 10 },
          { kind: 'value', row: 1, column: 1, value: 'text' },
          { kind: 'formula', row: 1, column: 0, source: '=A2' },
          { kind: 'formula', row: 1, column: 2, source: '=AVERAGE($A$1:$A$2)' },
          { kind: 'formula', row: 2, column: 0, source: '=AVERAGE(A1:A2)' },
          { kind: 'formula', row: 2, column: 1, source: '=SUM(A1:A2)' },
          { kind: 'formula', row: 2, column: 2, source: '=MIN(A1:A2)' },
          { kind: 'formula', row: 2, column: 3, source: '=MAX(A1:A2)' },
          { kind: 'formula', row: 2, column: 4, source: '=COUNT(A1:A2)' },
          { kind: 'formula', row: 3, column: 0, source: '=A2+1' },
          { kind: 'formula', row: 3, column: 1, source: '=AVERAGE(A4)' },
          { kind: 'formula', row: 3, column: 2, source: '=AVERAGE(B4)' },
          { kind: 'formula', row: 4, column: 0, source: '=B2+1' },
          { kind: 'formula', row: 4, column: 1, source: '=AVERAGE(A5)' },
          {
            kind: 'formula',
            row: 5,
            column: 0,
            source: '=IFERROR(AVERAGE(A1:A2),7)',
          },
          {
            kind: 'formula',
            row: 6,
            column: 0,
            source: '=IF(TRUE,B2+1,AVERAGE(A2))',
          },
        ],
      },
      {
        name: 'Sales Data',
        cells: [
          {
            kind: 'formula',
            row: 0,
            column: 0,
            source: '=AVERAGE(Sheet1!A1:A2)',
          },
        ],
      },
    ]);

    const bySource = new Map(
      results.map((result) => [
        result.source,
        [result.value, result.error] as const,
      ])
    );
    expect(bySource).toEqual(
      new Map([
        ['=A2', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        [
          '=AVERAGE($A$1:$A$2)',
          [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
        ],
        [
          '=AVERAGE(A1:A2)',
          [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
        ],
        ['=SUM(A1:A2)', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=MIN(A1:A2)', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=MAX(A1:A2)', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=COUNT(A1:A2)', [1, undefined]],
        ['=A2+1', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=AVERAGE(A4)', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=AVERAGE(B4)', [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR]],
        ['=B2+1', ['#VALUE!', undefined]],
        ['=AVERAGE(A5)', ['#VALUE!', undefined]],
        ['=IFERROR(AVERAGE(A1:A2),7)', [7, undefined]],
        ['=IF(TRUE,B2+1,AVERAGE(A2))', ['#VALUE!', undefined]],
        [
          '=AVERAGE(Sheet1!A1:A2)',
          [CIRCULAR_REFERENCE_ERROR, CIRCULAR_REFERENCE_ERROR],
        ],
      ])
    );
  }, 15_000);

  it('propagates a cycle through AVERAGE regardless of its position in the range', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -100, max: 100 }), {
          minLength: 2,
          maxLength: 6,
        }),
        fc.nat(5),
        fc.boolean(),
        async (values, position, absolute) => {
          const circularRow = position % values.length;
          const cells: SheetInputCell[] = values.map((value, row) =>
            row === circularRow
              ? { kind: 'formula', row, column: 0, source: `=A${row + 1}` }
              : { kind: 'value', row, column: 0, value }
          );
          const range = absolute
            ? `$A$1:$A$${values.length}`
            : `A1:A${values.length}`;
          const source = `=AVERAGE(${range})`;
          cells.push({ kind: 'formula', row: 0, column: 1, source });

          const results = await calculateFormulas([{ name: 'Sheet1', cells }]);
          expect(results.find(({ column }) => column === 1)).toMatchObject({
            source,
            value: CIRCULAR_REFERENCE_ERROR,
            error: CIRCULAR_REFERENCE_ERROR,
          });
        }
      ),
      { seed: 20261203, numRuns: 12 }
    );
  }, 15_000);

  it('preserves the selected branch error when only the unused branch averages a cycle', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('text', 'word', 'n/a'),
        fc.integer({ min: 1, max: 100 }),
        fc.boolean(),
        async (text, addend, selectFirst) => {
          const selected = `B1+${addend}`;
          const unused = 'AVERAGE(A1:A2)';
          const source = selectFirst
            ? `=IF(TRUE,${selected},${unused})`
            : `=IF(FALSE,${unused},${selected})`;
          const results = await calculateFormulas([
            {
              name: 'Sheet1',
              cells: [
                { kind: 'formula', row: 0, column: 0, source: '=A1' },
                { kind: 'value', row: 1, column: 0, value: addend },
                { kind: 'value', row: 0, column: 1, value: text },
                { kind: 'formula', row: 0, column: 2, source },
              ],
            },
          ]);

          const result = results.find(({ column }) => column === 2);
          expect(result?.value).toBe('#VALUE!');
          expect(result?.error).toBeUndefined();
        }
      ),
      { seed: 20261203, numRuns: 12 }
    );
  }, 15_000);
});
