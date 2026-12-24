import { afterAll, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { factsForAsk } from '../src/facts/ask';
import { changedRecords, changesForAsk } from '../src/facts/changes';
import { asksChanges, heldIn, periodsIn } from '../src/facts/when';
import { askContext, askRecords } from '../src/generate/ask-context';
import { dayWord } from '../src/chat/quotes';
import { daysIn } from '../src/generate/old-values';
import { memoryKeychain, temporaryHome } from './helpers';

// A Tuesday.
const NOW = new Date(2026, 11, 22, 10).getTime();
const read = (question: string) => periodsIn(question, NOW).map(({ from, until }) => `${from ?? ''}..${until ?? ''}`);

describe('dates in a question', () => {
  test.each([
    ['Where was the opening in November?', '2026-11-01..2026-11-30'],
    ['Where was it in March 2025?', '2025-03-01..2025-03-31'],
    ['What was the venue last November?', '2026-11-01..2026-11-30'],
    ['Who led it in November last year?', '2025-11-01..2025-11-30'],
    ['What changed since Monday?', '2026-12-21..2026-12-22'],
    ['What changed since Tuesday?', '2026-12-15..2026-12-22'],
    ['What did I note on 5 December?', '2026-12-05..2026-12-05'],
    ['Venue on December 5th, 2025', '2025-12-05..2025-12-05'],
    ['Venue on 2026-02-28', '2026-02-28..2026-02-28'],
    ['Who was the host before June 2026?', '..2026-05-31'],
    ['Who was the host after June 2026?', '2026-07-01..2026-12-22'],
    ['The status until 2025', '..2025-12-31'],
    ['Budget between March and May 2026', '2026-03-01..2026-05-31'],
    ['Budget from 2024 to 2025', '2024-01-01..2025-12-31'],
    ['What was new last week?', '2026-12-14..2026-12-20'],
    ['What changed yesterday?', '2026-12-21..2026-12-21'],
    ['Where was it two months ago?', '2026-10-01..2026-10-31'],
    ['What changed in the last 7 days?', '2026-12-15..2026-12-22'],
    ['Revenue in Q3 2026', '2026-07-01..2026-09-30'],
    ['Where will it be in March?', '2027-03-01..2027-03-31'],
    ['Buổi khai trương ở đâu vào tháng 11?', '2026-11-01..2026-11-30'],
    ['Tháng mười một năm ngoái ai phụ trách?', '2025-11-01..2025-11-30'],
    ['Có gì thay đổi từ thứ hai?', '2026-12-21..2026-12-22'],
    ['Có gì thay đổi từ thứ hai tuần trước?', '2026-12-14..2026-12-22'],
    ['Trạng thái ngày 5 tháng 12 năm 2025', '2025-12-05..2025-12-05'],
    ['Địa điểm ngày 05/11/2026 là gì?', '2026-11-05..2026-11-05'],
    ['Ai dẫn chương trình trước tháng 6 năm 2026?', '..2026-05-31'],
    ['Tuần trước có gì mới?', '2026-12-14..2026-12-20'],
    ['3 ngày trước có gì mới?', '2026-12-19..2026-12-19'],
    ['Ngân sách năm 2025 là bao nhiêu?', '2025-01-01..2025-12-31'],
    ['Từ năm 2024 đến năm 2025 ngân sách ra sao?', '2024-01-01..2025-12-31'],
    ['Sẽ tổ chức ở đâu vào tháng 3?', '2027-03-01..2027-03-31'],
  ])('%s', (question, period) => { expect(read(question)).toEqual([period]); });

  // A wrong list of what is due is worse than none: the model has today's date and the dates of the records.
  test.each([
    'What is due before the end of this week?', 'Which invoices are due before the end of December?', 'What is due after the start of January?', 'What is due by the start of January?', 'What is due by the beginning of January?',
    'What is due before the beginning of January?', 'What is due by the middle of January?', 'What is due before mid January?', 'What is due by early January?', 'What is due after late January?', 'What is due from the end of December?',
    'What is due from today to mid January?', 'What is due between the end of December and 5 January?',
    'Việc nào có hạn trước cuối tháng này?', 'Hóa đơn nào đến hạn trước cuối tuần này?', 'Việc nào có hạn sau đầu tháng 1?', 'Việc nào có hạn đến đầu tháng 1?', 'Việc nào có hạn trước giữa tháng 1?', 'Việc nào có hạn giữa tháng 1?', 'Việc nào có hạn từ hồi cuối tháng 11?',
  ])('no dates when a word before the date moves the day: %s', (question) => { expect(read(question)).toEqual([]); });

  test.each(['What is due before the end of this week?', 'What tasks are due before the end of December?', 'Việc nào đến hạn trước cuối tháng này?', 'What is due before the end of 2027?', 'việc đến hạn giữa tháng 1'])(
    'asked on Christmas Eve, no dates: %s', (question) => { expect(periodsIn(question, new Date(2026, 11, 24, 10).getTime())).toEqual([]); });

  test.each([
    ['Where did the family stay at the end of May and the start of June 2026?'], ['Cuối tháng 5 và đầu tháng 6 năm 2026 gia đình ở đâu?'], ['Where did the family stay before the end of June 2026?'],
  ])('a question about the past keeps its dates: %s', (question) => { expect(read(question).length).toBeGreaterThan(0); });

  // Asked on 22 December, a Tuesday. These do not ask what is due.
  test.each([
    ['What do I have to do before the end of this week?', '..2026-12-27'], ['Tôi phải làm gì trước cuối tuần này?', '..2026-12-27'], ['How many meetings do I have before the end of this month?', '..2026-12-31'], ['Việc nào chưa xong trước cuối tháng này?', '..2026-12-31'],
    ['What do I have to do after the start of next week?', '2026-12-28..'], ['Who was the host after the start of 2025?', '2025-01-01..2026-12-22'], ['Sau đầu năm 2025 ai là chủ nhà?', '2025-01-01..2026-12-22'],
    ['What do I have to do before the start of next week?', '..2026-12-27'], ['Who was the host after the end of June 2026?', '2026-07-01..2026-12-22'],
    ['Who was the host at the end of May and the start of June 2026?', '2026-05-01..2026-05-31', '2026-06-01..2026-06-30'], ['Cuối tháng 5 và đầu tháng 6 năm 2026 ai là chủ nhà?', '2026-05-01..2026-05-31', '2026-06-01..2026-06-30'],
    ['How much is the rent compared to the start of 2025?', '2025-01-01..2025-12-31'], ['Where did the family stay before the end of June 2026?', '..2026-06-30'],
    ['What did we decide yesterday about paying before the end of this month?', '2026-12-21..2026-12-21', '..2026-12-31'], ['What changed before the end of November?', '..2026-11-30'],
  ])('before the end and after the start of some days: %s', (question, ...periods) => { expect(read(question)).toEqual(periods as string[]); });

  test('every date of an earlier answer is still found', () => {
    expect(daysIn('The rent is due before the end of January. The key was handed over on 5 December 2026.', NOW)).toEqual([dayWord('2026-12-05')]);
  });

  test.each([
    ['Which invoices are due next week?', '2026-12-28..2027-01-03'], ['How many tasks are due next week?', '2026-12-28..2027-01-03'], ['Is anything due tomorrow?', '2026-12-23..2026-12-23'], ['What is due for Anna before 28 December?', '..2026-12-27'],
    ['What is due by the end of this week?', '..2026-12-27'], ['What is due after the end of this month?', '2027-01-01..'], ['What is due before the start of January?', '..2026-12-31'], ['What is due from the start of January?', '2027-01-01..'],
    ['Hóa đơn nào đến hạn tuần sau?', '2026-12-28..2027-01-03'], ['Có bao nhiêu việc đến hạn ngày mai?', '2026-12-23..2026-12-23'], ['Việc nào có hạn đến cuối tháng này?', '..2026-12-31'], ['Việc nào có hạn trước đầu tháng 1?', '..2026-12-31'],
    ['Việc nào có hạn từ đầu tháng 1?', '2027-01-01..'], ['Việc nào có hạn giữa tháng 1 và tháng 3?', '2027-01-01..2027-03-31'],
  ])('what is due keeps its dates: %s', (question, period) => { expect(read(question)).toEqual([period]); });

  // Asked on 22 December. Last year's day would be 360 days away.
  test.each([
    ['Which tasks are due before 28 December?', '..2026-12-27'],
    ['Which tasks are due by January 5?', '..2027-01-05'],
    ['What is due in January?', '2027-01-01..2027-01-31'],
    ['What is due before 28 November?', '..2026-11-27'],
    ['Who is free on 28 December?', '2026-12-28..2026-12-28'],
    ['Việc nào có hạn trước ngày 28 tháng 12?', '..2026-12-27'],
    ['Ngày 28 tháng 12 có gì?', '2026-12-28..2026-12-28'],
    ['Hạn chót trong tháng 1 là gì?', '2027-01-01..2027-01-31'],
    ['Where was I on 28 December?', '2025-12-28..2025-12-28'],
    ['What changed since 28 December?', '2025-12-28..2026-12-22'],
    ['What is new since 28 December?', '2025-12-28..2026-12-22'],
    ['Who led it in January?', '2026-01-01..2026-01-31'],
  ])('without a year, the closest day: %s', (question, period) => { expect(read(question)).toEqual([period]); });

  // Tuesday 22 December: "Friday" is the 25th for what is to come and the 18th for what has been.
  test.each([
    ['Which tasks are due before Friday?', '..2026-12-24'],
    ['What is due by Friday?', '..2026-12-25'],
    ['What is due Friday?', '2026-12-25..2026-12-25'],
    ['What is due by Tuesday?', '..2026-12-22'],
    ['What is due before Tuesday?', '..2026-12-28'],
    ['What is due on Friday next week?', '2027-01-01..2027-01-01'],
    ['What is due this Friday?', '2026-12-25..2026-12-25'],
    ["What's on Friday?", '2026-12-25..2026-12-25'],
    ['Who is free on Friday?', '2026-12-25..2026-12-25'],
    ['What changed on Friday?', '2026-12-18..2026-12-18'],
    ['Did they call on Friday?', '2026-12-18..2026-12-18'],
    ['Việc nào có hạn trước thứ sáu?', '..2026-12-24'],
    ['Việc nào có hạn vào thứ 6 tuần sau?', '2027-01-01..2027-01-01'],
    ['Thứ sáu này có gì?', '2026-12-25..2026-12-25'],
    ['Có gì thay đổi từ thứ sáu?', '2026-12-18..2026-12-22'],
  ])('a day of the week: %s', (question, period) => { expect(read(question)).toEqual([period]); });

  test.each([
    ['What is due between 25 and 28 December?', '2026-12-25..2026-12-28'],
    ['What is due from 25 to 28 December?', '2026-12-25..2026-12-28'],
    ['What is due December 25-28?', '2026-12-25..2026-12-28'],
    ['What is due from 28 December to 5 January?', '2026-12-28..2027-01-05'],
    ['What is due from December 28 to January 5?', '2026-12-28..2027-01-05'],
    ['Việc nào có hạn từ ngày 25 đến ngày 28 tháng 12?', '2026-12-25..2026-12-28'],
    ['Việc nào có hạn từ ngày 28 tháng 12 đến ngày 5 tháng 1?', '2026-12-28..2027-01-05'],
    ['What is due from December 5 to 8 January?', '2026-12-05..2027-01-08'],
    ['Việc nào có hạn từ ngày 5 tháng 1 đến ngày 8 tháng 2?', '2027-01-05..2027-02-08'],
    ['Việc nào có hạn trước 28 tháng 12?', '..2026-12-27'],
    ['Việc nào có hạn trước 28/12?', '..2026-12-27'],
    ['What is due after 20 December?', '2026-12-21..'],
    ['What is due from today?', '2026-12-22..'],
    ['What is due after 28 December?', '2026-12-29..'],
  ])('a stretch of days: %s', (question, period) => { expect(read(question)).toEqual([period]); });

  test.each([
    ['What is in the plan for last 28 December?', '2025-12-28..2025-12-28'],
    ['What is new since last 28 December?', '2025-12-28..2026-12-22'],
    ['Who is on duty next 5 December?', '2027-12-05..2027-12-05'],
    ['Ngày 28 tháng 12 vừa rồi có gì?', '2025-12-28..2025-12-28'],
    ['Có gì vào ngày 5 tháng 12 sắp tới?', '2027-12-05..2027-12-05'],
  ])('last and next: %s', (question, period) => { expect(read(question)).toEqual([period]); });

  test.each([
    ['2026-12-28', 'What is due on 28 December?', '2026-12-28..2026-12-28'],
    ['2026-12-28', 'What is due before 28 December?', '..2026-12-27'],
    ['2026-12-28', 'Where was I last 28 December?', '2025-12-28..2025-12-28'],
    ['2026-12-31', 'What is due by 1 January?', '..2027-01-01'],
    ['2027-01-02', 'What is due before 28 December?', '..2026-12-27'],
    ['2027-01-02', 'What did I do on 28 December?', '2026-12-28..2026-12-28'],
    ['2027-01-02', 'What is due before 5 January?', '..2027-01-04'],
    ['2028-02-20', 'What is due by 29 February?', '..2028-02-29'],
    ['2028-03-05', 'Việc nào có hạn trước ngày 29 tháng 2?', '..2028-02-28'],
  ])('asked on %s: %s', (today, question, period) => {
    expect(periodsIn(question, new Date(`${today}T10:00:00`).getTime()).map(({ from, until }) => `${from ?? ''}..${until ?? ''}`)).toEqual([period]);
  });

  test('two dates can be compared', () => {
    expect(read('Was the venue in October or in November different?')).toEqual(['2026-10-01..2026-10-31', '2026-11-01..2026-11-30']);
  });

  test('a year nobody named is marked as assumed', () => {
    expect(periodsIn('in November', NOW)[0]).toMatchObject({ assumed: true, words: 'november' });
    expect(periodsIn('in November 2026', NOW)[0]).toMatchObject({ assumed: false });
  });

  test.each(['May I see the plan?', 'Where is the opening?', 'Is the budget 2000 euros?', 'The march to the harbour', 'Venue on 04/05/2026', 'Venue on 31 February 2026', 'What is due before 29 February?', 'Việc nào có hạn trước ngày 29 tháng 2?', 'Dùng đến 1/2 ngân sách',
    'Lần thứ hai họp ở đâu?', 'Who is the second host?', 'Version 2.1 and room 12'])('no date is made up from "%s"', (question) => { expect(read(question)).toEqual([]); });

  test('asks about changes', () => {
    expect(['What changed since Monday?', 'Có gì mới?'].every(asksChanges)).toBe(true);
    expect(asksChanges('Where was it in November?')).toBe(false);
  });
});

describe('whether a fact held', () => {
  const TODAY = '2026-12-22';
  const november = { from: '2026-11-01', until: '2026-11-30' };
  const fact = (values: object) => ({ from: null, until: null, past: false, learned: '2026-12-05', changed: '2026-12-05', ...values });
  test.each([
    ['from before, still true', november, fact({ from: '2026-03' }), 'held'],
    ['from later', november, fact({ from: '2026-12-02' }), 'did not hold'],
    ['from an unknown day, learned later', november, fact({}), 'unknown'],
    ['from an unknown day, learned before', november, fact({ learned: '2026-10-01' }), 'held'],
    ['begun within it', november, fact({ from: '2026-11-10' }), 'held for part of it'],
    ['begun in that month, no day', november, fact({ from: '2026-11' }), 'held for at least part of it'],
    ['only the year is known', november, fact({ from: '2026' }), 'unknown'],
    ['ended before', november, fact({ past: true, until: '2026-10' }), 'did not hold'],
    ['ended within it', november, fact({ past: true, from: '2026-01', until: '2026-11-10' }), 'held for part of it'],
    ['ended later', november, fact({ past: true, from: '2026-01', until: '2026-12-02' }), 'held'],
    ['ended on an unknown day', november, fact({ past: true, from: '2026-01' }), 'unknown'],
    ['now, in a period up to today', { from: '2026-12-21', until: '2026-12-31' }, fact({}), 'held'],
    ['true now, asked about later', { from: '2027-03-01', until: '2027-03-31' }, fact({}), 'unknown'],
    ['begins later, asked about after that', { from: '2027-03-01', until: '2027-03-31' }, fact({ from: '2027-02' }), 'held'],
  ] as const)('%s', (_, period, known, expected) => { expect(heldIn(period, known, TODAY)).toBe(expected); });
});

describe('what a question about a time gets', () => {
  const home = temporaryHome();
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  afterAll(() => { app.close(); home.cleanup(); });
  const { store, db } = app;
  const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime();
  const note = (title: string) => store.createRecords('default-notes', [{ title, body: 'first' }])[0]!.id;
  const fact = (record: string, label: string, value: string, more: object = {}) => {
    const row = { from: null, until: null, state: 'current', learned: at(12, 5), ...more };
    db.query(`INSERT INTO facts (id, record_id, label, value, true_from, true_until, learned_at, state, actor, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?)`)
      .run(crypto.randomUUID(), record, label, value, row.from, row.until, row.learned, row.state, row.learned);
  };
  /** Puts the newest version of a record on another day. */
  const wrote = (id: string, time: number) => db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT max(id) FROM record_versions WHERE record_id = ?)').run(time, id);
  const november = periodsIn('in November', NOW);

  test('facts that held then come first and say so, even when newer ones fill the list', () => {
    const id = note('Opening');
    fact(id, 'Venue', 'Harbour hall', { from: '2026-03', until: '2026-12-01', state: 'past', learned: at(3, 1) });
    fact(id, 'Host', 'Lena');
    for (let n = 0; n < 14; n += 1) fact(id, `Detail ${n}`, 'x', { from: '2026-12-10' });
    expect(factsForAsk(db, id, [], NOW).some((item) => item.value === 'Harbour hall')).toBe(false);
    const read = factsForAsk(db, id, november, NOW);
    expect(read).toHaveLength(12);
    expect(read.slice(0, 2).map((item) => [item.value, item.inPeriod])).toEqual([
      ['Harbour hall', { '2026-11-01 to 2026-11-30': 'held' }], ['Lena', { '2026-11-01 to 2026-11-30': 'unknown' }]]);
    expect(read[2]!.inPeriod).toEqual({ '2026-11-01 to 2026-11-30': 'did not hold' });
  });

  test('records changed then are found within the scope only, with what changed', () => {
    const [mine, other] = [note('Mine'), note('Other')];
    for (const id of [mine, other]) {
      wrote(id, at(10, 1));
      store.updateRecord(id, { ...store.getRecord(id).data, body: 'second '.repeat(60) });
      wrote(id, at(11, 9));
      store.updateRecord(id, { ...store.getRecord(id).data, body: 'third' });
      wrote(id, at(12, 9));
    }
    const all = store.listCollections().map((item) => item.id);
    expect(changedRecords(store, november, { collections: all }, NOW).sort()).toEqual([mine, other].sort());
    expect(changedRecords(store, november, { collections: all, ids: [mine] }, NOW)).toEqual([mine]);
    expect(changedRecords(store, november, { collections: ['default-tasks'] }, NOW)).toEqual([]);
    const { changes: [change, ...rest], total } = changesForAsk(store, mine, november, NOW);
    expect(total).toBe(1);
    expect(rest).toEqual([]);
    expect(change).toMatchObject({ on: '2026-11-09', what: 'changed', fields: [{ from: 'first' }] });
    expect(String((change as unknown as { fields: { to: string }[] }).fields[0]!.to).length).toBeLessThan(170);
    const { lines } = askContext(store, askRecords(store, [mine, other]), undefined, false, undefined, undefined, { periods: november, changed: new Set([mine]) });
    expect(lines.map((line) => line.includes(' changes ['))).toEqual([true, false]);
  });

  test('later versions do not hide what changed then, and changes that do not fit are counted', () => {
    const id = note('Often saved');
    wrote(id, at(10, 1));
    const save = (text: string, day: number) => { store.updateRecord(id, { ...store.getRecord(id).data, body: text }); wrote(id, day); };
    for (let n = 1; n <= 12; n += 1) save(`november ${n}`, at(11, n));
    for (let n = 0; n < 80; n += 1) save(`december ${n}`, at(12, 5));
    const { changes, total } = changesForAsk(store, id, november, NOW);
    expect(total).toBe(12);
    expect(changes).toHaveLength(6);
    expect(changes[0]).toMatchObject({ on: '2026-11-12', fields: [{ from: 'november 11', to: 'november 12' }] });
    expect(changesForAsk(store, id, periodsIn('on 1 November', NOW), NOW)).toMatchObject({ total: 1, changes: [{ fields: [{ from: 'first', to: 'november 1' }] }] });
    const { lines } = askContext(store, askRecords(store, [id]), undefined, false, undefined, undefined, { periods: november, changed: new Set([id]) });
    expect(lines[0]).toContain('(6 more changes not shown)');
  });
});
