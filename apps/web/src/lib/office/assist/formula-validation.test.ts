// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { APPROVED_FORMULA_LIMITS } from './contracts';
import {
  APPROVED_FORMULA_FUNCTIONS,
  validateFormulaSource,
} from './formula-validation';

describe('Office assist formula validation', () => {
  it('accepts approved functions, cross-sheet refs, literals, and unary/postfix operators', () => {
    const validFormulas = [
      '=SUM(A1:A10)',
      "=SUM('Sales Data'!$A$1:A2)*2",
      '=IFERROR(AVERAGE(B2:B20), 0)',
      '=ROUND(MAX(C1:C5)-MIN(C1:C5), 2)',
      '=IF(AND(A1>=10, B1<>0, NOT(C1=FALSE)), COUNTA(D1:D5), COUNT(E1:E5))',
      '=OR(A1<=5, ABS(-B1)>1.5E+2)',
      '=50%+A1*10%',
      '="WEBSERVICE(A1)"',
      '=--(A1>0)',
    ];

    for (const formula of validFormulas) {
      expect(validateFormulaSource(formula)).toMatchObject({
        valid: true,
        source: formula,
      });
    }

    const detailed = validateFormulaSource(
      "=SUM('Sales Data'!$A$1:A2)+ROUND(AVERAGE(B1:B4), 1)"
    );
    expect(detailed).toEqual({
      valid: true,
      source: "=SUM('Sales Data'!$A$1:A2)+ROUND(AVERAGE(B1:B4), 1)",
      functions: ['SUM', 'ROUND', 'AVERAGE'],
      referenceCount: 2,
      referenceCost: 6,
    });
  });

  it('tracks the exact 13 approved functions', () => {
    expect([...APPROVED_FORMULA_FUNCTIONS].sort()).toEqual([
      'ABS',
      'AND',
      'AVERAGE',
      'COUNT',
      'COUNTA',
      'IF',
      'IFERROR',
      'MAX',
      'MIN',
      'NOT',
      'OR',
      'ROUND',
      'SUM',
    ]);
  });

  it.each([
    '=IF(FALSE,WEBSERVICE("https://example.com"),0)',
    '=_xlfn.WEBSERVICE("https://example.com")',
    '=INDIRECT("A1")',
    '=OFFSET(A1,1,0)',
    "='[Foreign.xlsx]Sheet'!A1",
    '=SUM(A:A)',
    '=SUM(1:2)',
    '=SUM(A1:BL1024)',
    '=A1025',
    '=BM1',
    `=${'1+'.repeat(256)}1`,
    '=NamedRange',
    '=SUM(A1:A2',
    '=SUM(A1:A2))',
    '=SUM()',
    '=SUM(A1,)',
    '=A1,B1',
    '=A1+',
    '=1**2',
    '=A1 B1',
    '=(1)(2)',
    '=SUM(A1)\n+1',
    'SUM(A1:A4)',
    '=',
  ])('rejects disallowed, malformed, or out-of-bounds formula %s', (source) => {
    expect(validateFormulaSource(source).valid).toBe(false);
  });

  it('enforces tightened sheetBounds when provided', () => {
    const tightBounds = { columnCount: 4, rowCount: 10 };
    expect(validateFormulaSource('=SUM(A1:D10)', tightBounds)).toMatchObject({
      valid: true,
      referenceCost: 40,
    });
    expect(validateFormulaSource('=E1', tightBounds).valid).toBe(false);
    expect(validateFormulaSource('=A11', tightBounds).valid).toBe(false);
  });

  it('enforces the cumulative referenced cell ceiling across multiple ranges', () => {
    // Each A1:D1024 range costs 4096 cells; 17 ranges = 69632 > 65536 while staying under 512 chars.
    const range = 'A1:D1024';
    const sixteen = `=SUM(${Array.from({ length: 16 }, () => range).join(',')})`;
    expect(sixteen.length).toBeLessThanOrEqual(
      APPROVED_FORMULA_LIMITS.formulaLength
    );
    expect(validateFormulaSource(sixteen)).toMatchObject({
      valid: true,
      referenceCount: 16,
      referenceCost: 65536,
    });

    const seventeen = `=SUM(${Array.from({ length: 17 }, () => range).join(',')})`;
    expect(seventeen.length).toBeLessThanOrEqual(
      APPROVED_FORMULA_LIMITS.formulaLength
    );
    expect(validateFormulaSource(seventeen).valid).toBe(false);
  });
});
