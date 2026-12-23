import { describe, expect, test } from 'bun:test';
import { prepare } from '../src/retrieval/rank';

const searches = ['lexical', 'outline', 'hybrid'] as const;

test('a very long line of spaces or signs is read in one pass', () => {
  // Inside the 50,000 characters that are read, so that the last sign counts.
  const long = 49_000;
  const lines = [
    `${' '.repeat(long)}x`, `Page 1${' '.repeat(long)}x`, `${'-'.repeat(long)}x`, `# a${' '.repeat(long)}x`, `# a${' #'.repeat(long / 2)}x`,
  ];
  const started = performance.now();
  for (const text of lines) prepare(Array.from({ length: 4 }, (_, n) => ({ id: String(n), title: '', text })))('a', 'hybrid', 1);
  // Trying every way to share the spaces takes many times longer than this, on any computer.
  expect(performance.now() - started).toBeLessThan(3_000);
  const path = (text: string) => prepare([{ id: 'a', title: '', text }])('lamp', 'outline', 1)[0]?.path;
  expect(path('--- Page 3 of 9 ---\n## C# ##\nThe lamp is new.')).toEqual(['Page 3', 'C#']);
}, 120_000);

test('a heading with nothing under it brings the text that belongs with it', () => {
  const ask = (text: string, question: string, method: typeof searches[number]) =>
    prepare([{ id: 'a', title: 'Harbour', text }, { id: 'b', title: 'Other', text: 'Rice and tea.' }])(question, method, 3)[0]!;
  const long = 'The oven is on order and the tiles are grey. '.repeat(60);
  for (const method of searches) {
    // The name of a field stands above the first heading of its text.
    expect(ask('## Details\n# Lease\n\nIt ends on Friday.', 'details', method).excerpt).toContain('ends on Friday');
    expect(ask(`## Details\n# Kitchen\n\n${long}`, 'kitchen', method).excerpt).toContain('The oven is on order');
    expect(ask('# Lease\nIt ends on Friday.\n\n# Decisions', 'decisions', method).excerpt).toContain('ends on Friday');
    // Headings without any text are the text.
    expect(ask('# Buy milk\n# Call Lena', 'milk', method).excerpt).toBe('# Buy milk\n# Call Lena');
  }
  // The place of the next section is still its own.
  expect(ask('# Lease\n# Garden\nTulips and a hedge.', 'tulips', 'hybrid').path).toEqual(['Garden']);
  const started = performance.now();
  expect(ask('# a\n'.repeat(12_000), 'a1 harbour', 'hybrid').excerpt.length).toBeLessThanOrEqual(1_400);
  expect(performance.now() - started).toBeLessThan(5_000);
});

test('a paragraph that begins with # is text, not a heading sent with every excerpt', () => {
  const text = `# ${'The tiles are grey and still on order. '.repeat(100)}The oven costs 900.`;
  for (const method of searches) {
    const [hit] = prepare([{ id: 'a', title: 'House', text }])('oven', method, 1);
    expect(hit!.path).toEqual([]);
    expect(hit!.excerpt).toContain('The oven costs 900');
  }
});

test('no word of a long text is left out of the search', () => {
  const syllables = (count: number, start: number) => Array.from({ length: count }, (_, n) => `b${(start + n).toString(36)}á`).join(' ');
  const passage = `${syllables(230, 0)} đồng ${syllables(20, 300)}`;
  expect(passage.length).toBeLessThan(1_400);
  const many = `${Array.from({ length: 5_000 }, (_, n) => `a${n.toString(36)}`).join(' ')}\n\nzebra`;
  for (const method of searches) {
    expect(prepare([{ id: 'a', title: 'Ghi', text: passage }])('đồng', method, 1)).toHaveLength(1);
    expect(prepare([{ id: 'a', title: 'Log', text: many }])('zebra', method, 1)[0]?.excerpt).toContain('zebra');
  }
});

test('both ways to write a Vietnamese tone are one word', () => {
  const search = prepare([
    { id: 'a', title: 'Danh bạ', text: 'Trần Hoá, thợ điện' }, { id: 'b', title: 'Danh bạ', text: 'Trần Hoà, thợ mộc' },
    { id: 'c', title: 'Danh bạ', text: 'Trần Thủy, thợ may' }, { id: 'd', title: 'Danh bạ', text: 'Trần Quý, thợ sơn' },
  ]);
  for (const method of searches) {
    expect(search('Trần Hòa', method, 4)[0]?.id).toBe('b');
    expect(search('Trần Thuỷ', method, 4)[0]?.id).toBe('c');
    expect(search('Trần Quý', method, 4)[0]?.id).toBe('d');
  }
});

test('a letter alone tells records apart', () => {
  const search = prepare(['A', 'B', 'C'].map((letter) => ({ id: letter, title: `Room ${letter}`, text: `Seats and a screen for room ${letter}.` })));
  for (const method of searches) {
    expect(search('Which screen is in room C?', method, 3)[0]?.id).toBe('C');
    expect(search("What is in room B's corner?", method, 3)[0]?.id).toBe('B');
  }
  // Pieces of words are no letters to look for.
  const letters = prepare(['l', 'm', 's', 'o'].map((letter) => ({ id: letter, title: '', text: `Shelf ${letter}` })));
  for (const method of searches) expect(letters("I'm asking for l'eau, Lena's and O'Brien's", method, 4)).toEqual([]);
});

test('dates, amounts and phone numbers are found however they are written', () => {
  const find = (question: string, right: string, ...wrong: string[]) => {
    const search = prepare([...wrong, right].map((text, n) => ({ id: `${n}`, title: 'Entry', text })));
    for (const method of searches) expect([question, method, search(question, method, 5)[0]?.excerpt]).toEqual([question, method, right]);
  };
  const others = ['Visit 2026-05-11', 'Visit 2026-10-12', 'Visit 2025-10-06', 'Visit 2026-11-05'];
  for (const day of ['5 October 2026', 'Oct 5, 2026', 'October 5th', '2026-10-05', '5/10/2026', '05.10.2026', 'ngày 5 tháng 10 năm 2026', 'ngay 5 thang 10', 'ngày 5/10']) {
    find(`visit ${day}`, 'Visit 2026-10-05', ...others);
    find('visit 2026-10-05', `Visit ${day}`, ...others);
  }
  for (const time of ['October 2026', 'tháng 10 năm 2026', 'tháng 10/2026', 'in October', '2026-10']) {
    find(`visit ${time}`, 'Visit 2026-10-05', 'Visit 2026-05-10', 'Visit 2025-05-10', 'Visit 2026-11-01');
  }
  for (const amount of ['1,200,000', '1.200.000', '1200000', '1.200.000đ', '1200000đ']) {
    find(`paid ${amount}`, 'Paid 1200000', 'Paid 200', 'Paid 1000', 'Paid 1200');
    find('paid 1200000', `Paid ${amount}`, 'Paid 200', 'Paid 1000', 'Paid 1200');
  }
  find('paid 1,200.50', 'Paid 1200.5', 'Paid 1200', 'Paid 50', 'Paid 1.5');
  for (const phone of ['0901 234 567', '0901.234.567', '+84 901 234 567', '(090) 1234567']) {
    find('number 0901234567', `Number ${phone}`, 'Number 0901 555 111', 'Number 234 567');
    find(`number ${phone}`, 'Number 0901234567', 'Number 0901555111', 'Number 567');
  }
});

test('a name is found with and without the sign inside it', () => {
  const ask = (name: string) => prepare([
    { id: 'a', title: 'Contact', text: 'Sam Oakley paints walls.' }, { id: 'b', title: 'Contact', text: `Sam ${name} mends pipes.` },
  ]);
  for (const method of searches) {
    for (const [asked, kept] of [['OBrien', "O'Brien"], ["O'Brien", 'OBrien'], ['O’Brien', "O'Brien"], ['Anne-Marie', 'Annemarie']] as const) {
      expect(ask(kept)(`Who is Sam ${asked}?`, method, 2)[0]?.id).toBe('b');
    }
  }
});

test('many records that say the same leave room for the others', () => {
  const log = (n: number, words = '') => ({ id: `log-${String(n).padStart(3, '0')}`, title: 'Stand-up',
    text: `Harbour project budget review: everyone said what they did, what comes next and what is in the way today, then we closed on time${words}.` });
  const answer = { id: 'z', title: 'Council', text: 'The review of the harbour project ended with a longer list of wishes, and after some talk the budget is now 40,000 for the whole year.' };
  const copies = Array.from({ length: 120 }, (_, n) => log(n));
  const numbered = Array.from({ length: 120 }, (_, n) => log(n, ` ${n}`));
  for (const method of searches) {
    for (const [docs, place] of [[copies, 2], [numbered, 3]] as const) {
      const hits = prepare([...docs, answer])('harbour project budget review', method, 20);
      expect(hits).toHaveLength(20);
      expect(hits.slice(0, place).map(({ id }) => id)).toContain('z');
    }
  }
});

test('notes that differ only in their numbers do not fill every place, and a year of bills still fits', () => {
  const weekly = Array.from({ length: 52 }, (_, n) => ({ id: `week${n}`, title: `Weekly notes 2025, week ${n + 1}`,
    text: `The council may give the workshop a budget of ${20 + n % 9},000. Round ${n}.` }));
  const answer = { id: 'answer', title: 'Council meeting', text: 'The council gave the workshop a budget of 40,000 for next year.' };
  const bills = Array.from({ length: 12 }, (_, n) => ({ id: `bill${n}`, title: 'Electricity bill', text: `Paid ${3_000 + n * 17} on 2026-${String(n + 1).padStart(2, '0')}-15.` }));
  const talks = Array.from({ length: 30 }, (_, n) => ({ id: `talk${n}`, title: `Talk ${n}`, text: 'Electricity came up again, nobody had the bill at hand and it was put off.' }));
  for (const method of searches) {
    expect(prepare([...weekly, answer])('What budget did the council give the workshop?', method, 20).map(({ id }) => id)).toContain('answer');
    expect(prepare([...talks, ...bills])('electricity bill paid', method, 20).filter(({ id }) => id.startsWith('bill'))).toHaveLength(12);
  }
});

describe('words and meaning together', () => {
  const logs = Array.from({ length: 40 }, (_, n) => ({ id: `log${n}`, title: `Kiln log ${n}`, text: `The kiln temperature was checked on round ${n}.` }));
  const words = { id: 'words', title: 'Repairs', text: 'The thermocouple of the kiln is broken, so its temperature reads wrong.' };
  const other = { id: 'other', title: 'Sửa chữa', text: 'Cảm biến nhiệt bị hỏng.' };
  const far = { id: 'far', title: 'Lunch', text: 'Soup and bread.' };
  const search = prepare([...logs, words, other, far]);

  test('the best match by words is near the top while the meaning index does not hold it yet', () => {
    const hits = search('kiln temperature thermocouple', 'hybrid', 20, logs.map(({ id }) => id));
    expect(hits.slice(0, 3).map(({ id }) => id)).toContain('words');
  });
  test('the closest in meaning is near the top when it shares no word, and what is far down that list is left out', () => {
    const hits = search('kiln temperature thermocouple', 'hybrid', 43, ['other', ...logs.map(({ id }) => id), 'far']);
    expect(hits.slice(0, 3).map(({ id }) => id)).toContain('other');
    expect(hits.map(({ id }) => id)).not.toContain('far');
  });
});
