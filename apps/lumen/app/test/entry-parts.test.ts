import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chosen, firstKind, kindsFor, rowsOf, slices } from '../src/ui/lib/entry/chart-data';
import { groupMoments, openAtFirst } from '../src/ui/lib/entry/groups';
import { numberColumn, withUnit } from '../src/ui/lib/entry/numbers';
import { linkTargets, type Part, readParts } from '../src/ui/lib/entry/parts';
import { type ChartTable, chartTable } from '../src/ui/lib/entry/table';
import { readViews, writeView } from '../src/ui/lib/entry/views';
import { readWhen } from '../src/ui/lib/entry/when';

const moments = (text: string) => { const part = readParts(text).find((item) => item.type === 'dates'); return part?.type === 'dates' ? part.items.map((item) => [item.when?.start ?? null, item.text]) : null; };
const table = (text: string) => chartTable(text.split('\n')) as ChartTable;
const joined = (parts: Part[]) => parts.map((part) => part.raw).join('');

describe('dates', () => {
  test('are read as people write them, in English and Vietnamese', () => {
    for (const [text, start] of [
      ['2026-11-18 signed', '2026-11-18'], ['18 Nov 2026 — signed', '2026-11-18'], ['18th November 2026', '2026-11-18'], ['Nov 18, 2026: x', '2026-11-18'], ['Sept. 3, 2026', '2026-09-03'],
      ['Wed, 18 Nov 2026', '2026-11-18'], ['18 thg 11, 2026 — ký', '2026-11-18'], ['ngày 18 tháng 11 năm 2026', '2026-11-18'], ['Thứ Tư, 18/11/2026', '2026-11-18'], ['18.11.2026', '2026-11-18'],
      ['2026-11-18T09:30:00Z start', '2026-11-18'], ['2026-11-18 09:30 start', '2026-11-18'], ['29 Feb 2028', '2028-02-29'],
    ] as const) expect([text, readWhen(text)?.start, readWhen(text)?.exact]).toEqual([text, start, 'day']);
    for (const [text, start, exact] of [['November 2026', '2026-11-01', 'month'], ['2026-11', '2026-11-01', 'month'], ['tháng 11 năm 2026', '2026-11-01', 'month'], ['11/2026', '2026-11-01', 'month'], ['2026: opened', '2026-01-01', 'year']] as const)
      expect(readWhen(text)).toMatchObject({ start, exact });
  });
  test('periods keep both ends', () => {
    for (const text of ['18–20 Nov 2026', '2026-11-18 to 2026-11-20', '18 Nov 2026 – 20 Nov 2026', '18-20 tháng 11 năm 2026']) expect([text, readWhen(text)]).toEqual([text, { start: '2026-11-18', end: '2026-11-20', exact: 'day', text }]);
    expect(readWhen('28 Nov – 3 Dec 2026')).toMatchObject({ start: '2026-11-28', end: '2026-12-03' });
  });
  test('that do not exist or cannot be told are no dates', () => {
    for (const text of ['31 Feb 2026', '2026-13-01', '2026 people came', '03/05/2026', '99/99/2026', 'May I ask', '18 Nov', '2026-11-181', '1.2.3', '']) expect([text, readWhen(text)]).toEqual([text, null]);
    expect(readWhen('03/05/2026', 'day-first')?.start).toBe('2026-05-03');
    expect(readWhen('03/05/2026', 'month-first')?.start).toBe('2026-03-05');
  });
});

describe('dated lists', () => {
  const list = '## Earlier context\n\n- **18 Nov 2026** — Kofi signed the lease.\n- **2 Oct 2026: Offer.** Two rooms\n  - north\n  - south\n- Call Lena\n\nAfter.';
  test('become moments, and the parts are still the same text', () => {
    expect(moments(list)).toEqual([['2026-11-18', 'Kofi signed the lease.'], ['2026-10-02', '**Offer.** Two rooms\n- north\n- south'], [null, 'Call Lena']]);
    expect(readParts(list).map((part) => part.type)).toEqual(['text', 'dates', 'text']);
  });
  test('text that follows a date stays a sentence', () => {
    expect(moments('- 2026-01-02 — # 1 in town\n- 2026-01-03: 3. floor\n- 2026-01-04 > 5 people')).toEqual([['2026-01-02', '\\# 1 in town'], ['2026-01-03', '3\\. floor'], ['2026-01-04', '\\> 5 people']]);
  });
  test('the list tells which number is the day', () => {
    expect(moments('- 03/05/2026 a\n- 20/05/2026 b')?.[0]?.[0]).toBe('2026-05-03');
    expect(moments('- 03/05/2026 a\n- 05/20/2026 b')?.[0]?.[0]).toBe('2026-03-05');
    expect(moments('- 03/05/2026 họp đầu năm\n- 04/05/2026 ký hợp đồng')?.[0]?.[0]).toBe('2026-05-03');
    expect(moments('- 03/05/2026 a\n- 04/05/2026 b')).toBeNull();
  });
  test('code, quotes, HTML, numbered lists and mostly undated lists are left alone', () => {
    const rows = '- 2026-01-02 a\n- 2026-01-03 b';
    for (const text of [`\`\`\`\n${rows}\n\`\`\``, `~~~md\n${rows}`, `<!--\n\n${rows}\n-->`, `<div>\n${rows}\n</div>`, `$$\n${rows}\n$$`, rows.replace(/^/gm, '> '), rows.replace(/^/gm, '    '), `1. one\n\n${rows.replace(/^/gm, '   ')}`, '- 2026-01-02 a\n- b\n- c\n- d', '- 2026-01-02 alone', `${rows}\n\nA claim[^1]\n\n[^1]: Source`])
      expect([text, readParts(text)]).toEqual([text, [{ type: 'text', raw: text }]]);
  });
  test('Vietnamese typed with separate accents is read too', () => {
    expect(moments('- ngày 18 tháng 11 năm 2026: ký\n- ngày 2 tháng 10 năm 2026: họp'.normalize('NFD'))).toEqual([['2026-11-18', 'ký'], ['2026-10-02', 'họp']]);
  });
  test('group by month or year, newest first unless asked, undated last', () => {
    const part = readParts(`${list.split('After')[0]}`).find((item) => item.type === 'dates');
    if (part?.type !== 'dates') throw Error();
    expect(groupMoments(part.items).map((group) => [group.key, group.items.length])).toEqual([['all', 3]]);
    expect(groupMoments(part.items, 'month').map((group) => group.key)).toEqual(['2026-11', '2026-10', '']);
    expect(groupMoments(part.items, 'month', true).map((group) => group.key)).toEqual(['2026-10', '2026-11', '']);
    expect(groupMoments(part.items, 'year').map((group) => [group.key, group.items.length])).toEqual([['2026', 2], ['', 1]]);
  });
  test('a very long list is read quickly and starts folded', () => {
    const text = Array.from({ length: 2_400 }, (_, at) => `- ${1900 + Math.floor(at / 24)}-${String(at % 12 + 1).padStart(2, '0')}-05 — note ${at}`).join('\n');
    const start = performance.now();
    const part = readParts(text)[0]!;
    expect(performance.now() - start).toBeLessThan(500);
    if (part.type !== 'dates') throw Error();
    const groups = groupMoments(part.items);
    expect(groups).toHaveLength(100);
    expect(openAtFirst(groups).size).toBe(1);
  });
});

describe('numbers', () => {
  test('are read with their unit in both ways of writing', () => {
    expect(numberColumn(['$1,200.50', '-$3', '(4)', ''])).toEqual({ values: [1200.5, -3, -4, null], unit: { before: '$', after: '' } });
    expect(numberColumn(['1.200.000 ₫', '500.000 ₫'])?.values).toEqual([1_200_000, 500_000]);
    expect(numberColumn(['12,5%', '7%'])).toEqual({ values: [12.5, 7], unit: { before: '', after: '%' } });
    expect(numberColumn(['1.2M', '300k', '2 tỷ'])?.values).toEqual([1_200_000, 300_000, 2_000_000_000]);
    expect(numberColumn(['1.234', '5.678'])?.values).toEqual([1.234, 5.678]);
    expect(numberColumn(['1.234', '5.678'], true)?.values).toEqual([1234, 5678]);
    expect([withUnit(1200, { before: '$', after: '' }, 'en'), withUnit(12.5, { before: '', after: '%' }, 'vi'), withUnit(-5, { before: '', after: 'kg' }, 'en')]).toEqual(['$1,200', '12,5%', '-5 kg']);
  });
  test('anything else is no number column', () => {
    for (const column of [['5 kg', '3 m'], ['18 Nov', '20 Nov'], ['v1.2.3', '2'], ['', '—'], ['1,23,4', '2'], ['=1+1', '2'], ['1e999', '2'], ['12-14', '3'], ['Infinity', '1'], ['9'.repeat(40), '1']]) expect([column, numberColumn(column)]).toEqual([column, null]);
  });
});

describe('tables', () => {
  const sales = table('| Month | Sales | Costs | Growth |\n| --- | ---: | ---: | --- |\n| Mar 2026 | $300 | $90 | 5% |\n| Jan 2026 | $100 | $80 | 2% |\n| Feb 2026 | $200 | | 3% |\n| Total | $600 | $170 | |');
  test('are drawn in the order of time, with gaps as gaps and without the total', () => {
    expect([sales.total, sales.over, firstKind(sales)]).toEqual(['Total', 'Month', 'line']);
    const series = chosen(sales, { as: 'line' });
    expect(series.map((item) => item.name)).toEqual(['Sales', 'Costs']);
    expect(rowsOf(sales, series).map((row) => [row.label, row.v1, row.v2])).toEqual([['Jan 2026', 100, 80], ['Feb 2026', 200, null], ['Mar 2026', 300, 90]]);
  });
  test('one axis never mixes units', () => {
    expect(chosen(sales, { as: 'bar', columns: [1, 3] }).map((item) => item.name)).toEqual(['Sales']);
    expect(chosen(sales, { as: 'bar', columns: [99] }).map((item) => item.name)).toEqual(['Sales', 'Costs']);
  });
  test('a pie shows the largest parts and one for the others', () => {
    const many = table(`| A | B |\n|-|-|\n${Array.from({ length: 9 }, (_, at) => `| p${at} | ${at + 1} |`).join('\n')}`);
    const parts = slices(many, many.series[0]!, 'Other');
    expect(parts.map((part) => part.label)).toEqual(['p5', 'p6', 'p7', 'p8', 'Other']);
    expect(parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1);
    expect(kindsFor(table('| A | B |\n|-|-|\n| x | -1 |\n| y | 2 |'))).not.toContain('pie');
  });
  test('years name rows, and names from the text are never used as keys', () => {
    expect(table('| Year | Staff |\n|-|-|\n| 2024 | 3 |\n| 2025 | 5 |').labels).toEqual(['2024', '2025']);
    const odd = table('| __proto__ | constructor |\n|-|-|\n| __proto__ | 1 |\n| a \\| b | 2 |');
    expect(odd.labels).toEqual(['proto', 'a | b']);
    expect(Object.keys(rowsOf(odd, odd.series)[0]!)).toEqual(['at', 'label', 'time', 'v1']);
  });
  test('without numbers, broken or huge tables stay as written', () => {
    for (const text of ['| A | B |\n|-|-|\n| x | y |\n| z | w |', '| A | B |\n|-|\n| 1 | 2 |\n| 1 | 2 |', '| A |\n|-|\n| 1 |\n| 2 |', `| A | B |\n|-|-|\n${'| a | 1 |\n'.repeat(3_000)}`]) expect(readParts(text)).toEqual([{ type: 'text', raw: text }]);
  });
});

test('the parts of any text join to exactly that text', () => {
  const pieces = ['\r\n', '\n', '\n\n', '\r', '- 2026-01-02 a', '- **3 Feb 2026** — b', '* 2026-01-03', '| A | B |\n|-|-|\n| x | 1 |\n| y | 2 |', '```', '~~~', '# Tiêu đề', '<!--', '-->', '$$', '  - c', '\t- d', '---', '> q', '1. n', 'chữ', ' ', '|', '\uD800', '[a]: https://example.com'];
  let seed = 7;
  const next = (most: number) => { seed = (seed * 48271) % 2147483647; return seed % most; };
  for (let run = 0; run < 3_000; run++) {
    const text = Array.from({ length: next(14) }, () => pieces[next(pieces.length)]).join(next(2) ? '\n' : '');
    expect(joined(readParts(text))).toBe(text);
  }
});

test('hostile text does not stall the page', () => {
  for (const text of ['- '.repeat(10_000), '|'.repeat(20_000), `|${'-|'.repeat(9_000)}\n|${'-|'.repeat(9_000)}`, '- 2026-01-02 a\n'.repeat(1_400), `- ${'1'.repeat(19_000)}`, `${' '.repeat(19_000)}x`, '[['.repeat(9_000), `| a | b |\n|-|-|\n| ${'[('.repeat(4_000)} | 1 |\n| ${'\\'.repeat(9_000)} | 2 |`]) {
    const start = performance.now();
    expect(joined(readParts(text))).toBe(text);
    expect(performance.now() - start).toBeLessThan(400);
  }
});

test('links listed at the end reach the part that uses them', () => {
  const complete = linkTargets('- 2026-01-02 [a][1]\n- 2026-01-03 b\n\n[1]: https://example.com');
  expect(complete('[a][1]')).toBe('[a][1]\n\n[1]: https://example.com');
  expect(complete('plain')).toBe('plain');
});

describe('the choice for an entry', () => {
  const kept = new Map<string, string>();
  const before = globalThis.localStorage;
  beforeAll(() => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) } }); });
  afterAll(() => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: before }); });
  test('is remembered, taken back, and never grows without end', () => {
    writeView('one', 'body.dates.x.0', { as: 'timeline', group: 'year', oldest: true });
    writeView('one', 'body.numbers.x.0', { as: 'line', columns: [2] });
    expect(readViews('one')).toEqual({ 'body.dates.x.0': { as: 'timeline', group: 'year', oldest: true }, 'body.numbers.x.0': { as: 'line', columns: [2] } });
    expect(writeView('one', 'body.dates.x.0', null)).toEqual({ 'body.numbers.x.0': { as: 'line', columns: [2] } });
    for (let at = 0; at < 900; at++) writeView(`entry-${at}`, 'body.dates.x.0', { as: 'timeline' });
    expect(kept.get('lumen.entryViews')!.length).toBeLessThan(48 * 1024);
    expect([Object.keys(readViews('entry-899')).length, Object.keys(readViews('entry-1')).length]).toEqual([1, 0]);
  });
  test('that cannot be read counts as none', () => {
    for (const stored of ['{', 'null', '[["one",{"a":{"as":"script"}}]]', '[["one",null]]', '{"one":1}']) { kept.set('lumen.entryViews', stored); expect(readViews('one')).toEqual({}); }
  });
});

test('a list item with a line separator of another kind ends like any other', () => {
  for (const sign of ['\u2028', '\u2029']) {
    const text = `Shopping\n\n- milk${sign}eggs\n- 3 January 2027 bread${sign}butter\n- 4 January 2027 tea\n`;
    expect(joined(readParts(text))).toBe(text);
    expect(readParts(`- a${sign}b`)).toHaveLength(1);
  }
});
