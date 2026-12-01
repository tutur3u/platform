import { expect, it } from 'vitest';
import { calculateFormulas, FORMULA_LIMITS } from './formula.ts';
import { formulaReferenceCost } from './formula-policy.ts';

it('counts reversed absolute range endpoints and rejects one extra row', () => {
  expect(formulaReferenceCost('=SUM($D$1024:$A$1)')).toBe(4096);
  expect(formulaReferenceCost('=SUM($E$819:$A$1)')).toBe(4095);
  expect(() => formulaReferenceCost('=SUM($E$820:$A$1)')).toThrow(
    'Formula range exceeds cell limit'
  );
});

it('rejects cumulative reference work across otherwise admissible sheets', async () => {
  const cells = Array.from({ length: 8 }, (_, row) => ({
    kind: 'formula' as const,
    row,
    column: 4,
    source: '=SUM(A1:D1024)',
  }));
  await expect(
    calculateFormulas([
      { name: 'First', cells },
      { name: 'Second', cells },
      { name: 'Third', cells: [{ ...cells[0]!, source: '=A1' }] },
    ])
  ).rejects.toThrow('Workbook exceeds formula limits');
});

it('enforces sheet, cell, and formula count ceilings', async () => {
  const tooManySheets = Array.from(
    { length: FORMULA_LIMITS.sheets + 1 },
    (_, index) => ({
      name: `S${index + 1}`,
      cells: [],
    })
  );
  await expect(calculateFormulas(tooManySheets)).rejects.toThrow(
    'Workbook exceeds sheet bounds'
  );

  const tooManyFormulas = Array.from(
    { length: FORMULA_LIMITS.formulas + 1 },
    (_, row) => ({
      kind: 'formula' as const,
      row,
      column: 0,
      source: '=1+1',
    })
  );
  await expect(
    calculateFormulas([{ name: 'Formulas', cells: tooManyFormulas }])
  ).rejects.toThrow('Workbook exceeds formula limits');

  const tooManyCells = Array.from(
    { length: FORMULA_LIMITS.cells + 1 },
    (_, index) => ({
      kind: 'value' as const,
      row: Math.floor(index / FORMULA_LIMITS.columns),
      column: index % FORMULA_LIMITS.columns,
      value: 1,
    })
  );
  await expect(
    calculateFormulas([{ name: 'Cells', cells: tooManyCells }])
  ).rejects.toThrow('Workbook exceeds cell limit');
});
