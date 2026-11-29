import { XLSX } from '@tuturuuu/ui/xlsx';
import { describe, expect, it } from 'vitest';
import {
  formResponseCell,
  serializeFormResponsesCsv,
  serializeFormResponsesWorkbook,
} from './export-format';

const rows = [
  ['Submitted at', 'Responder', '@Question'],
  ['2026-04-10', '=HYPERLINK("https://attacker.example")', -5],
  ['2026-04-11', 'Mai', '+1+cmd|calc\nsecond'],
  ['2026-04-12', 'Lan', 'Câu trả lời - một'],
].map((row) => row.map(formResponseCell));

describe('form response exports', () => {
  it('keeps numeric answers numeric and stringifies the rest', () => {
    expect(formResponseCell(-5)).toBe(-5);
    expect(formResponseCell(['a', 'b'])).toBe('a,b');
    expect(formResponseCell(undefined)).toBe('');
    expect(formResponseCell(Number.NaN)).toBe('NaN');
  });

  it('escapes respondent formulas in CSV, including multi-line ones', () => {
    expect(serializeFormResponsesCsv(rows).split('\n')).toEqual([
      `"Submitted at","Responder","'@Question"`,
      `"2026-04-10","'=HYPERLINK(""https://attacker.example"")","-5"`,
      `"2026-04-11","Mai","'+1+cmd|calc`,
      `second"`,
      `"2026-04-12","Lan","Câu trả lời - một"`,
    ]);
  });

  it('writes escaped text cells and numeric cells to XLSX', () => {
    const workbook = XLSX.read(serializeFormResponsesWorkbook(rows), {
      type: 'array',
    });
    const sheet = workbook.Sheets.Responses;

    expect(sheet?.C1).toMatchObject({ t: 's', v: "'@Question" });
    expect(sheet?.B2).toMatchObject({
      t: 's',
      v: `'=HYPERLINK("https://attacker.example")`,
    });
    expect(sheet?.B2?.f).toBeUndefined();
    expect(sheet?.C2).toMatchObject({ t: 'n', v: -5 });
    expect(sheet?.C3).toMatchObject({ t: 's', v: "'+1+cmd|calc\nsecond" });
    expect(sheet?.C4).toMatchObject({ t: 's', v: 'Câu trả lời - một' });
  });
});
