import { expect, test } from 'bun:test';
import { calendarOnly, cellMoment, codesIn, dayOrder, momentsIn, namesIn, readNumbers, timesIn } from '../src/questions/cells';
import { atLeast, drawn, step } from '../src/questions/chance';
import { aboutOf, conflicts, empties, outliers } from '../src/questions/finders';
import { mismatches } from '../src/questions/matches';
import type { Finding } from '../src/questions/types';
import { plainQuestion } from '../src/questions/words';
import { tablesOf } from '../src/questions/tables';

test('a day is read only when the file says which number is the day', () => {
  expect(dayOrder('03/04/2026, 25/04/2026')).toBe('day');
  expect(dayOrder('03/04/2026, 04/25/2026')).toBe('month');
  expect(dayOrder('03/04/2026')).toBeNull();
  const days = (text: string, order: 'day' | 'month' | null = null, year?: number) => momentsIn(text, order, year).map(({ day }) => day);
  expect(days('on 03/04/2026')).toEqual([]);
  expect(days('on 03/04/2026', 'day')).toEqual(['2026-04-03']);
  expect(days('on 03/04/2026', 'month')).toEqual(['2026-03-04']);
  expect(days('2026-10-13, 13.10.26, 21 November 2026, ngày 5 tháng 11 năm 2026, Nov 7, 2026', 'day')).toEqual(['2026-10-13', '2026-10-13', '2026-11-21', '2026-11-05', '2026-11-07']);
  expect(days('13/10 and 31/02', 'day', 2026)).toEqual(['2026-10-13']);
  expect(days('13/10', 'day')).toEqual([]);
  expect(days('31/02/2026', 'day')).toEqual([]);
  expect(cellMoment('2026-10-13 07:49', null)).toEqual({ day: '2026-10-13', minute: 469 });
  expect(timesIn('from 9:05 to 14h30, not 25:00')).toEqual(['09:05', '14:30']);
});

test('the numbers of a column tell what their signs mean', () => {
  expect(readNumbers(['1,250', '900', '12,000'])).toEqual([1250, 900, 12000]);
  expect(readNumbers(['1.250', '0.900', '1.5'])).toEqual([1.25, 0.9, 1.5]);
  expect(readNumbers(['1.234.567', '1,234.50', undefined])).toEqual([1234567, 1234.5, undefined]);
});

test('codes and names are known by their shape', () => {
  expect(codesIn('Lot HX-2041 and pump IM07 on 13/10/2026 at 10am, call 0901 555 019, 3rd time')).toEqual(['HX-2041', 'IM07', '0901555019']);
  expect(namesIn('with Mara Quill and Lê Thị Sen. The end')).toEqual(['Mara Quill', 'Lê Thị Sen']);
});

test('tables are known by their shape, sentences with commas are none', () => {
  const csv = tablesOf('date,name,mark\n2026-10-01,"Quill, Mara",late\n2026-10-02,Ivo,ok\n2026-10-03,Sen,ok\n2026-10-04,Sen,ok\n2026-10-05,Sen,ok', null);
  expect(csv).toHaveLength(1);
  expect(csv[0]!.rows[0]!.cells).toEqual(['2026-10-01', 'Quill, Mara', 'late']);
  expect(tablesOf('Sheet1\nRegister\t\t\nName\tRoom\tNote\nMara\t4\t\nIvo\t5\tnew', null)[0]!.head).toEqual(['Name', 'Room', 'Note']);
  expect(tablesOf('| Name | Room |\n| --- | --- |\n| Mara | 4 |\n| Ivo | 5 |', null)[0]!.rows).toHaveLength(2);
  expect(tablesOf('Dear all, thanks\nWe came, we saw\nIt rained, sadly\nBye, Mara', null)).toEqual([]);
  expect(tablesOf('Name\t01/10/2026\t02/10/2026\t13/10/2026\nMara\tL\t\tL\nIvo\t\tL\t', 'day')[0]!.days).toEqual([undefined, '2026-10-01', '2026-10-02', '2026-10-13']);
});

test('chance is counted, and a rising line is no step', () => {
  expect(atLeast(10, 10, 0.5)).toBeCloseTo(1 / 1024, 8);
  expect(drawn(10, 3, 3, 3)).toBeCloseTo(1 / 120, 8);
  expect(step([5, 6, 5, 6, 5, 20, 21, 20, 21, 20])).toMatchObject({ at: 5 });
  expect(step(Array.from({ length: 20 }, (_, at) => at))).toBeNull();
  expect(step(Array.from({ length: 20 }, (_, at) => at % 2 ? 5 : 9))).toBeNull();
  expect(step([4, 4, 4, 4, 4, 4, 4, 4])).toBeNull();
});

test('a part of the calendar names nobody', () => {
  for (const text of ['Fri', 'Thursday 8 October', 'Mon 19 Oct', 'Thứ Hai', '12 tháng 10']) expect([text, calendarOnly(text)]).toEqual([text, true]);
  for (const text of ['Friday market', 'RC-0110', '1015-01', 'Mara Quill']) expect([text, calendarOnly(text)]).toEqual([text, false]);
  expect(namesIn('On Mon 19 Oct with Ivo Brandt')).toEqual(['Ivo Brandt']);
});

test('two lists of the same things show the one that is missing and the one that differs', async () => {
  const { familyOf } = await import('./data-questions-world');
  const rows = Array.from({ length: 20 }, (_, at) => [`VK-${100 + at}`, String(40 + at * 3)]);
  const book = familyOf('Book', ['Bill', 'Sum'], rows);
  const bank = familyOf('Bank', ['Reference', 'Out', 'Day'], rows.filter((_, at) => at !== 7).map(([bill, sum], at) => [bill!, at === 12 ? '999' : sum!, 'x']));
  const found = mismatches({ docs: new Map(), tokens: new Map(), labels: new Set(), marks: new Set(), families: [book, bank] });
  expect(found.map(({ kind, who, values }) => [kind, who, values.one, values.two])).toEqual([['missing', ['VK-107'], 'Book', 'Bank'], ['conflict', ['VK-113'], '79', '999']]);
  expect(mismatches({ docs: new Map(), tokens: new Map(), labels: new Set(), marks: new Set(), families: [book, familyOf('Other', ['Reference', 'Out'], rows.slice(0, 9))] })).toEqual([]);
});

test('sums and sizes that are wide by nature are no surprise, one far away value is', async () => {
  const { familyOf } = await import('./data-questions-world');
  const day = (at: number) => `2026-10-${String(at + 1).padStart(2, '0')}`;
  const usual = Array.from({ length: 14 }, (_, at) => [`Boat ${String.fromCharCode(65 + at)}`, day(at), String(20 + at * 3 % 7)]);
  const values = (rows: string[][]) => outliers(familyOf('Fuel', ['Boat', 'Day', 'Litres'], rows)).map(({ values }) => values.value);
  expect(values(usual.map((row, at) => at === 5 ? [row[0]!, row[1]!, '310'] : row))).toEqual(['310']);
  const total = familyOf('Fuel', ['Boat', 'Day', 'Litres'], [...usual, ['All of them', '', '450']]);
  total.rows.at(-1)!.last = true;
  expect(outliers(total)).toEqual([]);
  expect(values(usual.map(([boat, on], at) => [boat!, on!, String(Math.round(10 * 1.9 ** at) + at % 3)]))).toEqual([]);
});

test('two files disagree only where both write the same sort of thing', async () => {
  const { familyOf } = await import('./data-questions-world');
  const names = Array.from({ length: 12 }, (_, at) => `Rower ${String.fromCharCode(65 + at)}`);
  const one = familyOf('Members', ['Rower', 'Boat', 'Since'], names.map((name, at) => [name, `B${at % 3}`, 'x']));
  const other = (cell: string) => familyOf('Autumn', ['Rower', 'Boat'], names.map((name, at) => [name, at === 4 ? cell : `B${at % 3}`]));
  const found = (cell: string) => conflicts({ docs: new Map(), tokens: new Map(), labels: new Set(), marks: new Set(), families: [one, other(cell)] }).map(({ who }) => who);
  expect(found('B2')).toEqual([['Rower E']]);
  expect(found('2026-10-28')).toEqual([]);
});

test('a code brings the name of its row, and a short sentence says which list it is about', async () => {
  const { familyOf } = await import('./data-questions-world');
  const names = Array.from({ length: 12 }, (_, at) => `Rower ${String.fromCharCode(65 + at)}`);
  const stays = familyOf('Boat house stays', ['Stay', 'Guest', 'Paid'], names.map((name, at) => [`ST-${300 + at}`, name, at === 4 ? '' : `day ${at}`]));
  expect(aboutOf(stays, [stays.rows[4]!], 'ST-304')).toEqual({ about: 'Rower E' });
  expect(aboutOf(stays, stays.rows.slice(0, 2), 'ST-304')).toEqual({});
  expect(aboutOf(stays, [stays.rows[4]!], 'Rower E')).toEqual({});
  const [open] = empties(stays, '2026-12-23');
  expect(plainQuestion(open!, 'en')).toBe('Why is Paid still empty for ST-304 (Rower E)?');
  expect(plainQuestion(open!, 'vi')).toBe('Vì sao Paid của ST-304 (Rower E) vẫn còn trống?');
  expect(plainQuestion({ ...open!, values: { ...open!.values, file: 'Stays' } }, 'en')).toBe('Why is Paid still empty for ST-304 (Rower E) in “Stays”?');
  const shared: Finding = { kind: 'shared', score: 5, records: [], who: ['Mara Quill'], values: { one: 'A', two: 'B', files: 2 }, days: [], quotes: [], near: [], sure: true };
  expect(plainQuestion(shared, 'en')).toBeNull();
});
