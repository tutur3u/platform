import { describe, expect, test } from 'bun:test';
import { prepare } from '../src/retrieval/rank';
import { tablesIn } from '../src/retrieval/table-heads';

const searches = ['lexical', 'outline', 'hybrid'] as const;
const places = ['Quiet Harbour', 'Silver Thistle', 'Cầu Vồng Đêm', 'Đồi Gió Xanh'];
const kinds = ['transport', 'printing', 'tools', 'meals', 'signage'];

/** A table in which every place comes back often, but only one row of each is about insurance. */
const rows = Array.from({ length: 160 }, (_, n) => {
  const at = Math.floor(n / 40);
  // Each place fills most of its own part of the table, and its insurance stands in the part of the next one.
  return n % 40 === 20 ? `2026-12-04,${places[(at + 3) % 4]},Fernhill Mutual,insurance,${1_300 + at}`
    : `2026-10-${String(n % 28 + 1).padStart(2, '0')},${places[n % 5 ? at : (n + at) % 4]},Orbit Cabs,${kinds[n % 5]},${100 + n}`;
});
const table = { id: 'table', title: 'expenses q4', text: ['## Text', 'date,project,vendor,category,amount', ...rows].join('\n') };
const others = Array.from({ length: 12 }, (_, n) => ({ id: `note${n}`, title: `Note ${n}`, text: `Lunch on day ${n} was soup and bread.` }));

describe('one row about both', () => {
  const search = prepare([table, ...others]);
  for (const method of searches) {
    test(`${method}: the row that holds every word is in the passage, not only rows that hold some`, () => {
      for (const place of places) {
        const row = rows.find((item) => item.includes(place) && item.includes('insurance'))!;
        for (const ask of [`How much did we pay for insurance on ${place}?`, `Tiền bảo hiểm (insurance) cho ${place} là bao nhiêu?`]) {
          const hit = search(ask, method, 5).find(({ id }) => id === 'table')!;
          expect(hit.excerpt).toContain(row);
          expect(hit.excerpt).toBe(table.text.slice(hit.start, hit.end));
          expect(hit.excerpt.length).toBeLessThanOrEqual(1_400);
        }
      }
    });
  }
});

test('a passage stays when no single line holds all of its words, or when its heading holds the rest', () => {
  const filler = (word: string) => `The ${word} was painted and the floor was cleaned again. `.repeat(18);
  const sections = [
    `# Quiet Harbour\n\nThe insurance costs 1,377 a year.\n\n${filler('hall')}`,
    `# Silver Thistle\n\nThe insurance costs 1,220 a year.\n\n${filler('gate')}`,
    `# Contacts\n\nThe harbour office answers on Monday.\n\n${filler('desk')}`,
  ];
  const search = prepare([{ id: 'plan', title: 'Plans', text: sections.join('\n\n') }, ...others]);
  for (const method of ['outline', 'hybrid'] as const) {
    const [hit] = search('What does the insurance of Quiet Harbour cost?', method, 3);
    expect(hit!.path).toEqual(['Quiet Harbour']);
    expect(hit!.excerpt).toContain('1,377');
  }
});

describe('the name of a column in the question', () => {
  const cell = (row: string, sign: string) => row.split(',').join(sign);
  // As text files hold them, and as rows of a spreadsheet are read, under the name of the sheet.
  for (const [kind, sign] of [['commas', ','], ['tabs', '\t'], ['bars', ' | ']] as const) {
    test(`counts for every row of a table with ${kind}`, () => {
      const text = ['## Text', 'Q4', cell('date,project,vendor,category,amount', sign), ...rows.map((row) => cell(row, sign))].join('\n');
      const search = prepare([{ id: 'table', title: 'expenses q4', text }, ...others]);
      for (const method of searches) {
        for (const place of places) {
          const row = cell(rows.find((item) => item.includes(place) && item.includes('insurance'))!, sign);
          for (const ask of [`What is the amount of the insurance for ${place}?`, `Date and amount of insurance for ${place}`, `Cho mình xem amount của insurance cho ${place}`]) {
            const hit = search(ask, method, 5).find(({ id }) => id === 'table')!;
            expect(hit.excerpt).toContain(row);
            expect(hit.excerpt).toBe(text.slice(hit.start, hit.end));
          }
        }
      }
    });
  }
  test('a table is known by its shape, and sentences and data without names are none', () => {
    const heads = (text: string) => tablesIn(text).map(({ head }) => head);
    expect(heads('Costs\nname,amount\nAnna,3\n"Lee, Kim",4\n\nEnd')).toEqual(['name,amount']);
    expect(heads('Jan\nname\tamount\nAnna\t3\nFeb\nname\ttotal\nAnna\t4')).toEqual(['name\tamount', 'name\ttotal']);
    expect(heads('| Name | Amount |\n|---|---|\n| Anna | 3 |')).toEqual(['| Name | Amount |']);
    expect(heads('Hello Anna, thank you, and see you.\nBread, milk, tea.\nIt costs 1,377 now.\nThat costs 1,220 now.')).toEqual([]);
    expect(heads('2026-12-04,Harbour,insurance,1377\n2026-12-05,Orchard,tools,90')).toEqual([]);
  });
});
