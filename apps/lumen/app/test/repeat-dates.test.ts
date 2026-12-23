import { expect, test } from 'bun:test';
import { nextBirthday } from '../src/domain/birthday';
import { birthdayRepeat, parseRepeat, parseRule, type Repeat, repeatOf, ruleText, writeRepeat } from '../src/domain/repeat';
import { after, daysBetween, nextTime, onOrAfter, restart, startOn } from '../src/domain/repeat-dates';

const from = (rule: string, start: string, time?: string, zone?: string) => startOn(parseRule(rule)!, start, time, zone)!;
const take = (repeat: Repeat, n: number) => daysBetween(repeat, repeat.start, '9000-01-01', n);
const short = (days: string[]) => days.map((day) => day.slice(2)).join(' ');

/** The examples of RFC 5545, section 3.8.5.3, that Lumen can store. Each starts on the day the document gives. */
const RFC: [string, string, string][] = [
  ['FREQ=DAILY;COUNT=10', '1997-09-02', '97-09-02 97-09-03 97-09-04 97-09-05 97-09-06 97-09-07 97-09-08 97-09-09 97-09-10 97-09-11'],
  ['FREQ=DAILY;INTERVAL=2', '1997-09-02', '97-09-02 97-09-04 97-09-06 97-09-08'],
  ['FREQ=DAILY;INTERVAL=10;COUNT=5', '1997-09-02', '97-09-02 97-09-12 97-09-22 97-10-02 97-10-12'],
  ['FREQ=WEEKLY;COUNT=10', '1997-09-02', '97-09-02 97-09-09 97-09-16 97-09-23 97-09-30 97-10-07 97-10-14 97-10-21 97-10-28 97-11-04'],
  ['FREQ=WEEKLY;INTERVAL=2;WKST=SU', '1997-09-02', '97-09-02 97-09-16 97-09-30 97-10-14 97-10-28 97-11-11'],
  ['FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH', '1997-09-02', '97-09-02 97-09-04 97-09-09 97-09-11 97-09-16 97-09-18 97-09-23 97-09-25 97-09-30 97-10-02 97-10-07'],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', '1997-09-02', '97-09-02 97-09-04 97-09-16 97-09-18 97-09-30 97-10-02 97-10-14 97-10-16'],
  ['FREQ=MONTHLY;COUNT=10;BYDAY=1FR', '1997-09-05', '97-09-05 97-10-03 97-11-07 97-12-05 98-01-02 98-02-06 98-03-06 98-04-03 98-05-01 98-06-05'],
  ['FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', '1997-09-07', '97-09-07 97-09-28 97-11-02 97-11-30 98-01-04 98-01-25 98-03-01 98-03-29 98-05-03 98-05-31'],
  ['FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', '1997-09-22', '97-09-22 97-10-20 97-11-17 97-12-22 98-01-19 98-02-16'],
  ['FREQ=MONTHLY;BYMONTHDAY=-3', '1997-09-28', '97-09-28 97-10-29 97-11-28 97-12-29 98-01-29 98-02-26'],
  ['FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15', '1997-09-02', '97-09-02 97-09-15 97-10-02 97-10-15 97-11-02 97-11-15 97-12-02 97-12-15 98-01-02 98-01-15'],
  ['FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', '1997-09-30', '97-09-30 97-10-01 97-10-31 97-11-01 97-11-30 97-12-01 97-12-31 98-01-01 98-01-31 98-02-01'],
  ['FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15', '1997-09-10', '97-09-10 97-09-11 97-09-12 97-09-13 97-09-14 97-09-15 99-03-10 99-03-11 99-03-12 99-03-13'],
  ['FREQ=YEARLY;COUNT=10;BYMONTH=6,7', '1997-06-10', '97-06-10 97-07-10 98-06-10 98-07-10 99-06-10 99-07-10 00-06-10 00-07-10 01-06-10 01-07-10'],
  ['FREQ=YEARLY;BYMONTH=3;BYDAY=TH', '1997-03-13', '97-03-13 97-03-20 97-03-27 98-03-05 98-03-12 98-03-19 98-03-26'],
  ['FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '1998-02-13', '98-02-13 98-03-13 98-11-13 99-08-13 00-10-13'],
  ['FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', '1997-09-13', '97-09-13 97-10-11 97-11-08 97-12-13 98-01-10 98-02-07'],
  ['FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', '1997-09-04', '97-09-04 97-10-07 97-11-06'],
  ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', '1997-09-29', '97-09-29 97-10-30 97-11-27 97-12-30 98-01-29'],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-08-05', '97-08-05 97-08-10 97-08-19 97-08-24'],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-08-05', '97-08-05 97-08-17 97-08-19 97-08-31'],
  ['FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', '2007-01-15', '07-01-15 07-01-30 07-02-15 07-03-15 07-03-30'],
];
test('the examples of the calendar standard give the days it says', () => {
  for (const [rule, start, days] of RFC) {
    const repeat = from(rule, start);
    expect([rule, repeat.start, short(take(repeat, days.split(' ').length))]).toEqual([rule, start, days]);
    if (rule.includes('COUNT=')) expect(take(repeat, 50).length).toBe(Number(/COUNT=(\d+)/.exec(rule)![1]));
  }
});

test('month ends, 29 February, quarters and the change of year', () => {
  const cases: [string, string, string][] = [
    // The 31st skips short months, and the last day does not.
    ['FREQ=MONTHLY', '2027-01-31', '27-01-31 27-03-31 27-05-31 27-07-31'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', '2027-01-31', '27-01-31 27-02-28 27-03-31 27-04-30'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', '2028-01-31', '28-01-31 28-02-29 28-03-31'],
    ['FREQ=YEARLY', '2028-02-29', '28-02-29 29-02-28 30-02-28 31-02-28 32-02-29'],
    ['FREQ=MONTHLY;BYMONTH=3,6,9,12;BYMONTHDAY=-1', '2026-12-22', '26-12-31 27-03-31 27-06-30 27-09-30 27-12-31'],
    ['FREQ=MONTHLY;INTERVAL=3', '2026-11-30', '26-11-30 27-05-30 27-08-30 27-11-30'],
    ['FREQ=WEEKLY;INTERVAL=2', '2026-12-22', '26-12-22 27-01-05 27-01-19'],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '2026-12-31', '26-12-31 27-01-01 27-01-04'],
    ['FREQ=MONTHLY;BYDAY=1MO', '2026-12-22', '27-01-04 27-02-01 27-03-01'],
    ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', '2026-12-22', '26-12-31 27-01-29 27-02-26'],
  ];
  for (const [rule, start, days] of cases) expect([rule, short(take(from(rule, start), days.split(' ').length))]).toEqual([rule, days]);
  expect(startOn(parseRule('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30')!, '2027-01-01')).toBeNull();
});

test('repeats within a day follow the clock of the person, also when it changes, and count as one entry a day', () => {
  const zone = 'America/New_York';
  const repeat = from('FREQ=MINUTELY;INTERVAL=90', '2027-03-13', '2330', zone);
  const times: string[] = [];
  let now = Date.parse('2027-03-14T04:00:00Z');
  for (let n = 0; n < 4; n += 1) {
    const next = nextTime(repeat, now, zone)!;
    times.push(next.time);
    now = Date.parse(`${next.day}T${next.time}:00Z`) + (`${next.day}T${next.time}` < '2027-03-14T02:00' ? 5 : 4) * 3_600_000 + 1_000;
  }
  // 2:30 does not exist that night: 90 minutes after 1:00 it is 3:30.
  expect(times).toEqual(['23:30', '01:00', '03:30', '05:00']);
  expect(daysBetween(repeat, '2027-03-13', '2027-03-16', 400, zone)).toEqual(['2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16']);
  const hourly = from('FREQ=HOURLY;UNTIL=20270315', '2027-03-13', '0900', 'Asia/Ho_Chi_Minh');
  expect(daysBetween(hourly, '2027-03-01', '2027-04-01', 400, 'Asia/Ho_Chi_Minh')).toEqual(['2027-03-13', '2027-03-14', '2027-03-15']);
});

test('days are the same days in every time zone', () => {
  const days = (zone: string) => daysBetween(from('FREQ=DAILY', '2027-03-26'), '2027-03-26', '2027-04-05', 400, zone);
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/London', 'America/New_York']) expect(days(zone)).toHaveLength(11);
});

test('a skipped or moved day leaves the rest alone', () => {
  const repeat: Repeat = { ...from('FREQ=WEEKLY', '2027-01-05'), skipped: ['2027-01-12', '2027-01-19'], moved: ['2027-01-21'] };
  expect(short(take(repeat, 4))).toBe('27-01-05 27-01-21 27-01-26 27-02-02');
  expect(onOrAfter(repeat, '2027-01-06')).toBe('2027-01-21');
  expect(after({ ...from('FREQ=WEEKLY;COUNT=2', '2027-01-05'), skipped: ['2027-01-12'] }, '2027-01-05')).toBeNull();
  expect(restart(from('FREQ=WEEKLY;BYDAY=TU', '2027-01-05'), '2027-01-06')).toMatchObject({ start: '2027-01-06', days: ['WE'] });
  expect(restart(from('FREQ=WEEKLY;BYDAY=TU,TH', '2027-01-05'), '2027-01-06')).toMatchObject({ start: '2027-01-07', days: ['TU', 'TH'] });
});

test('what is stored reads back the same, and what Lumen cannot carry out is refused', () => {
  const repeat: Repeat = { ...from('RRULE:FREQ=WEEKLY;BYDAY=TU;INTERVAL=2;UNTIL=20270330', '2027-01-05'), skipped: ['2027-01-19'], moved: ['2027-01-20'], done: '2026-12-22' };
  const text = writeRepeat(repeat);
  expect(text).toBe('DTSTART;VALUE=DATE:20270105\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20270330\nEXDATE;VALUE=DATE:20270119\nRDATE;VALUE=DATE:20270120\nX-LUMEN-DONE:20261222');
  expect(writeRepeat(repeatOf(text)!)).toBe(text);
  expect(writeRepeat(from('FREQ=MINUTELY;INTERVAL=90;UNTIL=20270106', '2027-01-05', '0930'))).toBe('DTSTART:20270105T093000\nRRULE:FREQ=MINUTELY;INTERVAL=90;UNTIL=20270106T235959');
  expect(ruleText(parseRule('byday=mo,tu;freq=weekly')!)).toBe('FREQ=WEEKLY;BYDAY=MO,TU');
  for (const wrong of ['every day', 'FREQ=SECONDLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;COUNT=2;UNTIL=20270101', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=MONTHLY;BYMONTHDAY=32',
    'RSCALE=CHINESE;FREQ=YEARLY', 'FREQ=DAILY;FREQ=DAILY', 'FREQ=DAILY;UNTIL=20270231', 'FREQ=DAILY;BYSETPOS=1', 'FREQ=DAILY\nSUMMARY:x', 'DTSTART:20270101', 'FREQ=DAILY=1']) expect([wrong, parseRepeat(wrong)]).toEqual([wrong, null]);
});

test('a birthday is the same kind of rule and agrees with the way it is shown', () => {
  for (const birthday of [{ month: 5, day: 4 }, { month: 2, day: 29 }, { year: 1992, month: 2, day: 29 }, { year: 1990, month: 12, day: 31 }]) {
    for (const today of ['2026-12-22', '2027-02-28', '2027-12-31', '2028-02-28', '2028-02-29', '2028-05-04', '2100-02-20']) {
      expect([birthday, today, onOrAfter(birthdayRepeat(birthday), today)]).toEqual([birthday, today, nextBirthday(birthday, today).date]);
    }
  }
});

test('the library works without a built-in Temporal, as in an older Bun', async () => {
  const run = Bun.spawn(['bun', '-e', "delete globalThis.Temporal; const { startOn, daysBetween } = await import('./src/domain/repeat-dates'); const { parseRule } = await import('./src/domain/repeat'); console.log(typeof Temporal, daysBetween(startOn(parseRule('FREQ=MONTHLY;BYMONTHDAY=-1'), '2027-01-01'), '2027-01-01', '2027-03-31').join())"], { cwd: new URL('..', import.meta.url).pathname, stdout: 'pipe', stderr: 'pipe' });
  expect((await new Response(run.stdout).text()).trim()).toBe('undefined 2027-01-31,2027-02-28,2027-03-31');
});
