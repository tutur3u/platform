// What a model reads of a record is what the app shows of it: no database names, no empty fields, and dates as people write them.
import { afterEach, expect, test } from 'bun:test';
import { dayWords, daysInWords, wordsInside } from '../src/generate/in-words';
import { localDay } from '../src/facts/dates';
import { addDays } from '../src/domain/repeat-dates';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const LARGE = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 20_000_000_000 };
const KINDS = [['cloud', 'cloud', LARGE], ['large', 'local', LARGE], ['small', 'local', { ...LARGE, bytes: 3_300_000_000 }]] as const;

test('a day is written out in the language of the question, and only a real day', () => {
  expect(dayWords('2026-12-31', 'en')).toBe('Thursday, 31 December 2026');
  // macOS writes "ngày" before the day, Linux doesn't.
  expect(dayWords('2026-12-31', 'vi')).toMatch(/^Thứ Năm, (?:ngày )?31 tháng 12, 2026$/);
  expect(dayWords('2026-12', 'en')).toBe('December 2026');
  for (const text of ['2026-02-31', '2026', 'soon', '2026-13']) expect(dayWords(text, 'en')).toBe(text);
  expect(daysInWords('2026-12-30 to 2026-12-31, file-2026-12-31 and 2026-12-31-a', 'en')).toBe('Wednesday, 30 December 2026 to Thursday, 31 December 2026, file-2026-12-31 and 2026-12-31-a');
});

test('facts and changes are written the same way, and a text of the person stays its own', () => {
  const fact = { fact: 'Status', value: 'in_progress', trueFrom: '2026-12', learned: '2026-12-31', inPeriod: { '2026-12-01 to 2026-12-31': 'held' } };
  expect<unknown>(wordsInside([fact], 'en')).toEqual([{ fact: 'Status', value: 'In progress', trueFrom: 'December 2026', learned: 'Thursday, 31 December 2026', inPeriod: { 'Tuesday, 1 December 2026 to Thursday, 31 December 2026': 'held' } }]);
  expect(wordsInside({ to: 'jan_smith', from: 'due 2026-12-31', moreFields: 2 }, 'en')).toEqual({ to: 'jan_smith', from: 'due 2026-12-31', moreFields: 2 });
});

for (const [name, provider, room] of KINDS) test(`${name}: an event, a task and a contact come with the names of the app, without what is empty, and with dates in words`, async () => {
  const { app: { store }, ask, open } = talk(cleanup, room);
  const day = addDays(localDay(Date.now()), 3);
  store.createRecords('default-events', [{ title: 'Harbour concert', start_date: day, end_date: day, start_time: null, end_time: null, details: 'Bring 2020-01-02 along.' }], 'user');
  store.createRecords('default-tasks', [{ title: 'Paint the harbour sign', due_date: day, status: 'in_progress', done: false }], 'user');
  store.createRecords('default-contacts', [{ name: 'Harbour Ilka', phone: '0700 555 131', birthday: '--05-04' }], 'user');
  for (const [language, question, names] of [
    ['en', 'What is planned at the harbour?', ['"Start date"', '"Due date"', '"In progress"', '"4 May"', '"phone"']],
    ['vi', 'Có gì sắp diễn ra ở harbour vậy bạn?', ['"Hạn"', '"Trạng thái"', '"Đang làm"', '"4 tháng 5"', '"Điện thoại"']],
  ] as const) {
    const { input, last } = await ask(open(), question, 'Yes.', { provider });
    const all = [input.system, ...input.messages.map(({ content }) => content)].join('\n');
    expect(all).not.toMatch(/start_time|end_time|start_date|due_date|in_progress|null/);
    // The blank times are not spoken of at all, as nobody asked for them.
    expect(all).not.toMatch(/Start time|End time|nothing is recorded for/);
    for (const word of names) expect(last).toContain(word);
    expect(last).toContain(`: ${dayWords(day, language)}, `);
    // What a person wrote stays as it was written. No other day is left in the form the database uses.
    expect(all.replace('Bring 2020-01-02 along.', '')).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  }
});

test('an earlier question is sent again with the same words, so a provider can keep what it read', async () => {
  const { app: { store }, ask, open } = talk(cleanup);
  store.createRecords('default-events', [{ title: 'Harbour concert', start_date: '2026-12-31', end_date: '2026-12-31', start_time: '19:00', end_time: '21:00' }], 'user');
  const chat = open();
  const first = await ask(chat, 'When is the harbour concert?', 'On Thursday, 31 December 2026 [1].');
  const second = await ask(chat, 'Buổi hòa nhạc đó bắt đầu lúc mấy giờ vậy?', '19:00 [1].');
  const records = first.last.slice(0, first.last.indexOf('\n', first.last.indexOf('Harbour concert')));
  expect(records).toContain('"Start time":"19:00"');
  expect(second.input.messages[0]!.content.startsWith(records)).toBe(true);
});
