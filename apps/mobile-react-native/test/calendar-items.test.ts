import {
  rangeHeading,
  toAgendaDays,
  toDayColumns,
  toDayEvents,
  toMonthDays,
  toSearchItems,
} from '../src/connected/calendar/calendarItems';
import {
  type CalendarDay,
  parseCalendarEvent,
  projectCalendarEvent,
  wallDateTimeInZone,
} from '../src/logic/calendar';
import { eventRow } from './calendar-server';

/** The days of the shown week, or the shown month, that an event is in. */
function daysOf(
  [start, end]: [string, string],
  day: CalendarDay,
  timeZone: string
) {
  const event = projectCalendarEvent(
    parseCalendarEvent(eventRow('x', start, end)),
    timeZone
  );
  const now = wallDateTimeInZone(new Date(start), timeZone);
  const until = { ...day, month: day.month + 1 };
  return {
    agenda: toAgendaDays([event], day, until, now, 'en').map(
      ({ dateKey }) => dateKey
    ),
    day: toDayEvents([event], day, now, 'en').timed.length,
    month: toMonthDays([event], day, day, 1, now, 'en')
      .days.filter(({ events }) => events.length > 0)
      .map(({ dateKey }) => dateKey),
  };
}

test('the search gets the readable text of a description', () => {
  const start = '2026-12-10T08:00:00Z';
  const event = projectCalendarEvent(
    parseCalendarEvent(
      eventRow('x', start, '2026-12-10T09:00:00Z', {
        description:
          '<p>G&agrave; r&aacute;n</p><a href="https://example.test">https://example.test</a>',
      })
    ),
    'UTC'
  );
  const now = wallDateTimeInZone(new Date(start), 'UTC');
  const [item] = toSearchItems([event], now, 'en');
  expect(item?.event.description).toBe('Gà rán\nhttps://example.test');
});

test('an event that ends at midnight is not in the day that begins then', () => {
  const event: [string, string] = [
    '2026-11-29T23:00:00Z',
    '2026-11-30T00:00:00Z',
  ];
  const on = (day: number) =>
    daysOf(event, { year: 2026, month: 11, day }, 'UTC');
  expect(on(30)).toMatchObject({ agenda: [], day: 0 });
  expect(on(29)).toEqual({
    agenda: ['2026-11-29'],
    day: 1,
    month: ['2026-11-29'],
  });
});

test('an event without a length at midnight stays in the day it begins', () => {
  const midnight = '2026-11-30T00:00:00Z';
  expect(
    daysOf([midnight, midnight], { year: 2026, month: 11, day: 30 }, 'UTC')
  ).toMatchObject({ agenda: ['2026-11-30'], day: 1 });
});

test('an event over the hour that a clock change repeats is shown', () => {
  // 02:45 until the second 02:15 on the clock.
  expect(
    daysOf(
      ['2026-10-25T00:45:00Z', '2026-10-25T01:15:00Z'],
      { year: 2026, month: 10, day: 25 },
      'Europe/Berlin'
    )
  ).toEqual({ agenda: ['2026-10-25'], day: 1, month: ['2026-10-25'] });
});

test('a week has a column for each day and bars for whole days', () => {
  const event = (id: string, start: string, end: string, extra = {}) =>
    projectCalendarEvent(
      parseCalendarEvent(eventRow(id, start, end, extra)),
      'UTC'
    );
  const day = (value: number, month = 12) => ({
    year: month === 1 ? 2027 : 2026,
    month,
    day: value,
  });
  const week = { start: day(28), end: day(4, 1) };
  const { days, allDay } = toDayColumns(
    [
      event('night', '2026-12-29T23:00:00Z', '2026-12-30T01:00:00Z'),
      event('trip', '2026-12-25T00:00:00Z', '2026-12-30T00:00:00Z'),
      event('holiday', '2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z'),
      event('later', '2027-01-04T00:00:00Z', '2027-01-05T00:00:00Z'),
    ],
    week,
    day(30),
    wallDateTimeInZone(new Date('2026-12-30T10:30:00Z'), 'UTC'),
    'en'
  );
  expect(
    days.map(({ dateKey, timedEvents }) => [
      dateKey,
      timedEvents.map(({ startMinutes, endMinutes }) => [
        startMinutes,
        endMinutes,
      ]),
    ])
  ).toEqual([
    ['2026-12-28', []],
    // An event over midnight is in both days.
    ['2026-12-29', [[1380, 1500]]],
    ['2026-12-30', [[-60, 60]]],
    ['2026-12-31', []],
    ['2027-01-01', []],
    ['2027-01-02', []],
    ['2027-01-03', []],
  ]);
  expect(days.map(({ currentMinutes }) => currentMinutes)).toEqual([
    null,
    null,
    630,
    null,
    null,
    null,
    null,
  ]);
  expect(allDay.map(({ event: { id }, ...bar }) => ({ id, ...bar }))).toEqual([
    {
      id: 'trip',
      startDayIndex: 0,
      endDayIndex: 1,
      continuesBefore: true,
      continuesAfter: false,
    },
    {
      id: 'holiday',
      startDayIndex: 4,
      endDayIndex: 4,
      continuesBefore: false,
      continuesAfter: false,
    },
  ]);
  expect(rangeHeading(week, 'en')).toBe('Dec 28, 2026 – Jan 3, 2027');
});
