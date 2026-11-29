import { describe, expect, it } from 'vitest';
import { financeRowsToCsv } from './export-csv';

function cells(csv: string) {
  const [header, ...rows] = csv.split('\r\n');
  return { header, rows };
}

describe('financeRowsToCsv', () => {
  it.each([
    '=HYPERLINK("https://attacker.example","Refund")',
    '+1+cmd|calc',
    '-2+3',
    '@SUM(A1:A9)',
    '\t=1+1',
  ])('neutralizes formula-leading description %j', (description) => {
    const { rows } = cells(financeRowsToCsv([{ description }]));
    const quoted = `"'${description.replaceAll('"', '""')}"`;
    expect(rows[0]).toBe(quoted);
  });

  it('neutralizes a formula that continues onto another line', () => {
    const csv = financeRowsToCsv([
      { description: '=WEBSERVICE("https://attacker.example")\nlunch' },
    ]);
    expect(csv).toContain(`"'=WEBSERVICE`);
  });

  it('keeps negative numeric amounts numeric and plain text untouched', () => {
    const csv = financeRowsToCsv([
      {
        amount: -50_000,
        description: 'Cơm trưa - team',
        wallet: 'Cash',
        tags: null,
      },
      { amount: 1_234.56, description: 'Salary', wallet: 'Bank', tags: 'a' },
    ]);
    expect(cells(csv)).toEqual({
      header: 'amount,description,wallet,tags',
      rows: ['-50000,Cơm trưa - team,Cash,', '1234.56,Salary,Bank,a'],
    });
  });
});
