import assert from 'node:assert/strict';
import test from 'node:test';
import { isWhole, planOf, type Timed } from '../src/page/agenda.ts';
import {
  clock,
  dayNames,
  dayOf,
  daysBetween,
  dueAt,
  fieldTime,
  fromFields,
  hasDueTime,
  hasStartTime,
  hourName,
  isoDate,
  longDate,
  monthTitle,
  shortDate,
  weekOf,
  weekTitle,
  writeTimes,
} from '../src/page/dates.ts';

const at = (day: number, hour = 0, minute = 0) =>
  new Date(2026, 11, day, hour, minute);
let last = 0;
const timed = (start: Date, end: Date): Timed => ({
  id: `e${++last}`,
  first: null,
  last: null,
  start: start.getTime(),
  end: end.getTime(),
});
const places = (events: Timed[], day = at(24)) =>
  planOf(events, day).blocks.map(({ from, span, lane }) => [from, span, lane]);

test('events stand at their quarter of an hour, and side by side', () => {
  assert.deepEqual(places([timed(at(24, 9), at(24, 10, 30))]), [
    [37, 6, '1/1'],
  ]);
  // One after the other is no overlap.
  assert.deepEqual(
    places([
      timed(at(24, 9), at(24, 10)),
      timed(at(24, 10), at(24, 11)),
      timed(at(24, 10, 30), at(24, 11, 30)),
    ]),
    [
      [37, 4, '1/1'],
      [41, 4, '1/2'],
      [43, 4, '2/2'],
    ]
  );
  // The third finds the lane of the first free again.
  assert.deepEqual(
    places([
      timed(at(24, 9), at(24, 10)),
      timed(at(24, 9, 30), at(24, 12)),
      timed(at(24, 10), at(24, 11)),
    ]).map(([, , lane]) => lane),
    ['1/2', '2/2', '1/2']
  );
  // Five need six lanes, and nobody is left out where there are too many.
  const many = (count: number) =>
    places(Array.from({ length: count }, () => timed(at(24, 9), at(24, 10))));
  assert.equal(many(5).at(-1)?.[2], '5/6');
  assert.equal(many(14).length, 14);
  assert.equal(many(14).at(-1)?.[2], '12/12');
});

test('short events, midnight and long ones stay inside their day', () => {
  assert.deepEqual(places([timed(at(24, 9), at(24, 9, 5))]), [[37, 2, '1/1']]);
  assert.deepEqual(places([timed(at(24, 23, 55), at(25, 0, 5))]), [
    [95, 2, '1/1'],
  ]);
  assert.deepEqual(places([timed(at(23, 22), at(24, 1))]), [[1, 4, '1/1']]);
  // It ended when this day began.
  assert.deepEqual(places([timed(at(23, 22), at(24))]), []);
  const long = timed(at(23, 12), at(24, 12));
  assert.equal(isWhole(long), true);
  assert.deepEqual(planOf([long], at(24)), { whole: [long], blocks: [] });
  const holiday = { ...long, first: '2026-12-24', last: '2026-12-25' };
  const days = [23, 24, 25, 26].map(
    (day) => planOf([holiday], at(day)).whole.length
  );
  assert.deepEqual(days, [0, 1, 1, 0]);
});

test('a due date without a time lasts until the end of its day', () => {
  const day = dueAt('2026-12-24', '') ?? 0;
  assert.equal(day, at(25).getTime() - 1);
  assert.equal(hasDueTime(day), false);
  assert.equal(hasDueTime(dueAt('2026-12-24', '23:59') ?? 0), true);
  assert.equal(hasDueTime(dueAt('2026-12-24', '00:00') ?? 0), true);
  assert.equal(hasStartTime(at(24).getTime()), false);
  assert.equal(hasStartTime(at(24, 7).getTime()), true);
  assert.equal(dueAt('', '10:00'), null);
  assert.equal(fromFields('0050-02-03', '')?.getFullYear(), 50);
  assert.equal(isoDate(fromFields('0050-02-03', '') ?? at(1)), '0050-02-03');
});

test('days are counted by the calendar, also when the clocks change', () => {
  assert.equal(daysBetween(at(24, 23), at(25, 1)), 1);
  assert.equal(daysBetween(new Date(2026, 2, 1), new Date(2026, 10, 30)), 274);
  assert.equal(isoDate(weekOf(at(27))), '2026-12-21');
  assert.equal(isoDate(weekOf(at(21))), '2026-12-21');
});

test('a week begins with the chosen day, and its names go along', () => {
  for (const [begins, first, before, name] of [
    ['monday', 21, 21, 'Mon'],
    ['sunday', 27, 20, 'Sun'],
    ['saturday', 26, 26, 'Sat'],
  ] as const) {
    // The week of Sunday 27 December. The day before it belongs to another one.
    assert.equal(isoDate(weekOf(at(27), begins)), `2026-12-${first}`);
    const eve = dayOf(weekOf(at(27), begins), -1);
    assert.equal(isoDate(dayOf(weekOf(eve, begins), 7)), `2026-12-${first}`);
    assert.equal(isoDate(weekOf(at(before), begins)), `2026-12-${before}`);
    const names = dayNames('en', begins);
    assert.equal(names[0], name);
    assert.equal(new Set(names).size, 7);
  }
  assert.equal(dayNames('vi', 'sunday').join(), 'CN,T2,T3,T4,T5,T6,T7');
  assert.equal(dayNames('vi', 'saturday').join(), 'T7,CN,T2,T3,T4,T5,T6');
});

test('times follow the chosen format, and fields never do', (t) => {
  t.after(() => writeTimes('24', 'en'));
  const times = [at(24), at(24, 9, 5), at(24, 12), at(24, 23, 59)];
  const all = () => [times.map(clock), [0, 9, 12, 13].map(hourName)];
  const usual = [
    ['00:00', '09:05', '12:00', '23:59'],
    ['00:00', '09:00', '12:00', '13:00'],
  ];
  assert.deepEqual(all(), usual);
  writeTimes('12', 'en');
  assert.deepEqual(all(), [
    ['12:00 AM', '9:05 AM', '12:00 PM', '11:59 PM'],
    ['12 AM', '9 AM', '12 PM', '1 PM'],
  ]);
  writeTimes('12', 'vi');
  assert.deepEqual(all(), [
    ['12:00 SA', '9:05 SA', '12:00 CH', '11:59 CH'],
    ['12 SA', '9 SA', '12 CH', '1 CH'],
  ]);
  assert.deepEqual(times.map(fieldTime), usual[0]);
  writeTimes('24', 'vi');
  assert.deepEqual(all(), usual);
});

test('dates read as people write them in both languages', () => {
  const now = at(24);
  const next = new Date(2027, 0, 3);
  assert.equal(longDate(now, 'en', now), 'Thursday 24 December');
  assert.equal(longDate(next, 'en', now), 'Sunday 3 January 2027');
  assert.equal(longDate(now, 'vi', now), 'Thứ Năm, 24 tháng 12');
  assert.equal(longDate(next, 'vi', now), 'Chủ Nhật, 3 tháng 1, 2027');
  assert.equal(shortDate(now, 'en', now), 'Thu 24 Dec');
  assert.equal(shortDate(next, 'vi', now), 'CN 3/1/2027');
  assert.equal(dayNames('en').join(), 'Mon,Tue,Wed,Thu,Fri,Sat,Sun');
  assert.equal(dayNames('vi').join(), 'T2,T3,T4,T5,T6,T7,CN');
  assert.equal(monthTitle(now, 'vi'), 'Tháng 12, 2026');
  assert.equal(weekTitle(at(21), 'en'), '21–27 December 2026');
  assert.equal(weekTitle(at(28), 'en'), '28 December 2026 – 3 January 2027');
  assert.equal(weekTitle(at(21), 'vi'), '21–27 tháng 12, 2026');
  assert.equal(weekTitle(at(28), 'vi'), '28/12/2026 – 3/1/2027');
});
