import { XLSX } from '@tuturuuu/ui/xlsx';
import { describe, expect, it } from 'vitest';
import { rowsToCsvBlob, rowsToXlsxBlob } from './spreadsheet-export';

const rows = [
  {
    Name: '=HYPERLINK("https://attacker.example","Open")',
    Note: '+1+cmd|calc\nsecond line',
    Balance: -50_000,
    Group: 'Lớp A - tối',
  },
  { Name: 'Mai', Note: '@SUM(A1:A9)', Balance: 12, Group: 'Lớp B' },
];

async function sheetCells(blob: Blob) {
  const workbook = XLSX.read(await blob.arrayBuffer(), { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('Workbook has no sheet');
  return workbook.Sheets[sheetName] as XLSX.WorkSheet;
}

describe('contacts spreadsheet exports', () => {
  it('writes CSV with formulas escaped and numbers numeric', async () => {
    const blob = rowsToCsvBlob(rows);

    expect(blob.type).toBe('text/csv;charset=utf-8;');
    expect((await blob.text()).split('\r\n')).toEqual([
      'Name,Note,Balance,Group',
      `"'=HYPERLINK(""https://attacker.example"",""Open"")","'+1+cmd|calc\nsecond line",-50000,Lớp A - tối`,
      `Mai,"'@SUM(A1:A9)",12,Lớp B`,
    ]);
  });

  it('writes XLSX text cells with formulas escaped and numbers numeric', async () => {
    const sheet = await sheetCells(rowsToXlsxBlob(rows, 'Export'));

    expect(sheet.A2).toMatchObject({
      t: 's',
      v: `'=HYPERLINK("https://attacker.example","Open")`,
    });
    expect(sheet.A2?.f).toBeUndefined();
    expect(sheet.B2).toMatchObject({ t: 's', v: "'+1+cmd|calc\nsecond line" });
    expect(sheet.C2).toMatchObject({ t: 'n', v: -50_000 });
    expect(sheet.D2).toMatchObject({ t: 's', v: 'Lớp A - tối' });
    expect(sheet.B3).toMatchObject({ t: 's', v: "'@SUM(A1:A9)" });
  });
});
