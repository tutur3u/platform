import {
  toAgendaDays,
  toDayEvents,
  toMonthDays,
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
