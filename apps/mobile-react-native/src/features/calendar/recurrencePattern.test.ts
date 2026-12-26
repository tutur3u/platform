import { makeWallDateTime } from '../../logic/calendar/wall-time';
import {
  buildRecurrenceRuleFromPattern,
  createInitialRecurrencePattern,
  earliestOrdinalWeekdayInMonth,
  expandRecurrenceOccurrences,
  followRecurrenceStart,
  formatRecurrenceLocalDateTime,
  formatRecurrenceSummary,
  isRecurrencePatternValidFor,
  parseRecurrenceLocalDateTime,
  parseRecurrencePositiveInt,
  recurrencePatternFromRule,
} from './recurrencePattern';
import type { CalendarRecurrencePattern } from './partsTypes';

describe('recurrencePattern pure functions', () => {
  test('creates initial weekly pattern, follows start shifts, and round-trips rules', () => {
    const monday = makeWallDateTime(2026, 11, 23, 9, 0, 0);
    const initial = createInitialRecurrencePattern(monday);

    expect(initial.frequency).toBe('weekly');
    expect(initial.interval).toBe(1);
    expect(initial.weekdays).toEqual(['MO']);
    expect(initial.monthDay).toBe(23);
    expect(initial.weekIndex).toBe(4);
    expect(isRecurrencePatternValidFor(initial, monday)).toBe(true);

    // Move start to 2026-11-30 (5th Monday -> weekIndex -1).
    const fifthMonday = makeWallDateTime(2026, 11, 30, 9, 0, 0);
    const followed = followRecurrenceStart(initial, monday, fifthMonday);
    expect(followed.weekdays).toEqual(['MO']);
    expect(followed.monthDay).toBe(30);
    expect(followed.weekIndex).toBe(-1);

    // Custom multi-weekday list is preserved when start shifts.
    const multiDay: CalendarRecurrencePattern = {
      ...initial,
      weekdays: ['FR', 'MO', 'WE'],
      endType: 'count',
      count: 6,
    };
    const tuesday = makeWallDateTime(2026, 11, 24, 9, 0, 0);
    expect(followRecurrenceStart(multiDay, monday, tuesday).weekdays).toEqual([
      'FR',
      'MO',
      'WE',
    ]);

    const rule = buildRecurrenceRuleFromPattern(multiDay, 'Asia/Ho_Chi_Minh');
    expect(rule.weekdays).toEqual(['MO', 'WE', 'FR']);
    expect(rule.count).toBe(6);

    const restored = recurrencePatternFromRule(rule, monday);
    expect(restored.weekdays).toEqual(['MO', 'WE', 'FR']);
    expect(restored.count).toBe(6);

    expect(formatRecurrenceLocalDateTime(monday)).toBe('2026-11-23T09:00:00');
    expect(parseRecurrenceLocalDateTime('2026-11-23T09:00:00')).toEqual(monday);
  });

  test('validates bounds, start-date alignment, and numeric parsing', () => {
    const friday = makeWallDateTime(2026, 12, 25, 9, 0, 0);
    const base = createInitialRecurrencePattern(friday);

    expect(isRecurrencePatternValidFor({ ...base, interval: 0 }, friday)).toBe(
      false
    );
    expect(
      isRecurrencePatternValidFor({ ...base, interval: 1001 }, friday)
    ).toBe(false);
    expect(isRecurrencePatternValidFor({ ...base, weekdays: [] }, friday)).toBe(
      false
    );
    expect(
      isRecurrencePatternValidFor({ ...base, weekdays: ['MO'] }, friday)
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...base, endType: 'count', count: 0 },
        friday
      )
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...base, endType: 'count', count: 10_001 },
        friday
      )
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...base, endType: 'until', until: makeWallDateTime(2026, 12, 24) },
        friday
      )
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...base, endType: 'until', until: makeWallDateTime(2026, 12, 25) },
        friday
      )
    ).toBe(true);

    expect(parseRecurrencePositiveInt('12')).toBe(12);
    expect(parseRecurrencePositiveInt(' 3 ')).toBe(3);
    expect(parseRecurrencePositiveInt('0')).toBe(0);
    expect(parseRecurrencePositiveInt('1.5')).toBe(0);
    expect(parseRecurrencePositiveInt('100000')).toBe(0);
  });

  test('handles month-end overflow for skip vs last-day across 28/29/30/31-day months', () => {
    const jan31 = makeWallDateTime(2026, 1, 31, 10, 0, 0);
    const skipPattern: CalendarRecurrencePattern = {
      ...createInitialRecurrencePattern(jan31),
      frequency: 'monthly',
      byWeekday: false,
      monthDay: 31,
      monthDayOverflow: 'skip',
      endType: 'count',
      count: 4,
    };

    const skipDates = expandRecurrenceOccurrences(
      skipPattern,
      jan31,
      'UTC'
    ).map((item) => item.dateKey);
    expect(skipDates).toEqual([
      '2026-01-31',
      '2026-03-31',
      '2026-05-31',
      '2026-07-31',
    ]);

    const lastDayPattern: CalendarRecurrencePattern = {
      ...skipPattern,
      monthDayOverflow: 'last-day',
      count: 5,
    };
    const lastDayDates = expandRecurrenceOccurrences(
      lastDayPattern,
      jan31,
      'UTC'
    ).map((item) => item.dateKey);
    expect(lastDayDates).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ]);

    // November 30 with monthDay 31 requires last-day overflow to be valid.
    const nov30 = makeWallDateTime(2026, 11, 30, 9, 0, 0);
    expect(
      isRecurrencePatternValidFor(
        { ...skipPattern, monthDayOverflow: 'skip' },
        nov30
      )
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...skipPattern, monthDayOverflow: 'last-day' },
        nov30
      )
    ).toBe(true);
  });

  test('handles leap years for Feb 29 yearly and monthly rules', () => {
    const leapDay = makeWallDateTime(2024, 2, 29, 8, 30, 0);
    const yearlySkip: CalendarRecurrencePattern = {
      ...createInitialRecurrencePattern(leapDay),
      frequency: 'yearly',
      month: 2,
      byWeekday: false,
      monthDay: 29,
      monthDayOverflow: 'skip',
      endType: 'count',
      count: 3,
    };

    expect(
      expandRecurrenceOccurrences(yearlySkip, leapDay, 'UTC').map(
        (o) => o.dateKey
      )
    ).toEqual(['2024-02-29', '2028-02-29', '2032-02-29']);

    const yearlyLastDay: CalendarRecurrencePattern = {
      ...yearlySkip,
      monthDayOverflow: 'last-day',
      count: 5,
    };
    expect(
      expandRecurrenceOccurrences(yearlyLastDay, leapDay, 'UTC').map(
        (o) => o.dateKey
      )
    ).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);

    // Monthly day 31 starting Jan 31, 2024 hits Feb 29 (leap year) with last-day.
    const jan31Leap = makeWallDateTime(2024, 1, 31, 9, 0, 0);
    const monthlyLeap: CalendarRecurrencePattern = {
      ...createInitialRecurrencePattern(jan31Leap),
      frequency: 'monthly',
      byWeekday: false,
      monthDay: 31,
      monthDayOverflow: 'last-day',
      endType: 'count',
      count: 3,
    };
    expect(
      expandRecurrenceOccurrences(monthlyLeap, jan31Leap, 'UTC').map(
        (o) => o.dateKey
      )
    ).toEqual(['2024-01-31', '2024-02-29', '2024-03-31']);
  });

  test('respects week start (Monday vs Sunday vs Saturday) for multi-week intervals', () => {
    // Wednesday 2026-01-07 with weekdays WE and SU, every 2 weeks.
    const wed = makeWallDateTime(2026, 1, 7, 10, 0, 0);
    const baseWeekly: CalendarRecurrencePattern = {
      ...createInitialRecurrencePattern(wed),
      frequency: 'weekly',
      interval: 2,
      weekdays: ['WE', 'SU'],
      endType: 'count',
      count: 4,
    };

    // Monday start: week 0 is Jan 5..Jan 11 (WE Jan 7, SU Jan 11); week 2 is Jan 19..Jan 25.
    const mondayStart = expandRecurrenceOccurrences(
      { ...baseWeekly, weekStartsOn: 'MO' },
      wed,
      'UTC'
    ).map((o) => o.dateKey);
    expect(mondayStart).toEqual([
      '2026-01-07',
      '2026-01-11',
      '2026-01-21',
      '2026-01-25',
    ]);

    // Sunday start: week 0 is Jan 4..Jan 10 (WE Jan 7); week 2 is Jan 18..Jan 24 (SU Jan 18, WE Jan 21).
    const sundayStart = expandRecurrenceOccurrences(
      { ...baseWeekly, weekStartsOn: 'SU' },
      wed,
      'UTC'
    ).map((o) => o.dateKey);
    expect(sundayStart).toEqual([
      '2026-01-07',
      '2026-01-18',
      '2026-01-21',
      '2026-02-01',
    ]);

    // Saturday start via options.firstDayOfWeek when weekStartsOn is null.
    const saturdayStart = expandRecurrenceOccurrences(
      { ...baseWeekly, weekStartsOn: null },
      wed,
      'UTC',
      { firstDayOfWeek: 6 }
    ).map((o) => o.dateKey);
    expect(saturdayStart).toEqual([
      '2026-01-07',
      '2026-01-18',
      '2026-01-21',
      '2026-02-01',
    ]);
  });

  test('preserves wall time across DST clock changes and handles nonexistent spring-forward and fall-back hours', () => {
    // America/New_York springs forward on 2026-03-08 (02:00 -> 03:00).
    const beforeSpring = makeWallDateTime(2026, 3, 7, 9, 0, 0);
    const daily9am: CalendarRecurrencePattern = {
      ...createInitialRecurrencePattern(beforeSpring),
      frequency: 'daily',
      interval: 1,
      endType: 'count',
      count: 3,
    };

    const springOccurrences = expandRecurrenceOccurrences(
      daily9am,
      beforeSpring,
      'America/New_York'
    );
    expect(springOccurrences.map((o) => o.dateKey)).toEqual([
      '2026-03-07',
      '2026-03-08',
      '2026-03-09',
    ]);
    // 09:00 EST (UTC-5) = 14:00Z; 09:00 EDT (UTC-4) = 13:00Z -> 23 hours apart.
    expect(
      (springOccurrences[1]!.utcStartMs - springOccurrences[0]!.utcStartMs) /
        3_600_000
    ).toBe(23);
    expect(springOccurrences[1]!.adjustedForDst).toBe(false);

    // Daily at 02:30 across spring-forward skips nonexistent 2026-03-08 without consuming COUNT (matches server).
    const beforeGap = makeWallDateTime(2026, 3, 7, 2, 30, 0);
    const gapOccurrences = expandRecurrenceOccurrences(
      { ...daily9am, count: 3 },
      beforeGap,
      'America/New_York'
    );
    expect(gapOccurrences.map((o) => o.dateKey)).toEqual([
      '2026-03-07',
      '2026-03-09',
      '2026-03-10',
    ]);
    for (const occ of gapOccurrences) {
      expect(occ.adjustedForDst).toBe(false);
      expect(occ.wallStart.hour).toBe(2);
      expect(occ.wallStart.minute).toBe(30);
    }

    // Fall-back on 2026-11-01 (01:30 occurs twice in America/New_York): selects earlier EDT instant (05:30Z).
    const beforeFall = makeWallDateTime(2026, 10, 31, 1, 30, 0);
    const fallOccurrences = expandRecurrenceOccurrences(
      { ...daily9am, count: 3 },
      beforeFall,
      'America/New_York'
    );
    expect(fallOccurrences.map((o) => o.dateKey)).toEqual([
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(new Date(fallOccurrences[1]!.utcStartMs).toISOString()).toBe(
      '2026-11-01T05:30:00.000Z'
    );
    // Oct 31 01:30 EDT -> Nov 1 01:30 EDT (first fold) = 24h; Nov 1 01:30 EDT -> Nov 2 01:30 EST = 25h.
    expect(
      (fallOccurrences[1]!.utcStartMs - fallOccurrences[0]!.utcStartMs) /
        3_600_000
    ).toBe(24);
    expect(
      (fallOccurrences[2]!.utcStartMs - fallOccurrences[1]!.utcStartMs) /
        3_600_000
    ).toBe(25);
  });

  test('computes earliest ordinal weekday and localized recurrence summaries', () => {
    // June 2026: 1=MO, 3=WE. 2nd week: MO=8, WE=10 -> earliest is 8.
    expect(earliestOrdinalWeekdayInMonth(2026, 6, ['WE', 'MO'], 2)).toBe(8);
    // November 2026: last Monday is Nov 30.
    expect(earliestOrdinalWeekdayInMonth(2026, 11, ['MO'], -1)).toBe(30);

    const start = makeWallDateTime(2026, 11, 23, 9, 0, 0);
    const weekly = createInitialRecurrencePattern(start);
    expect(formatRecurrenceSummary(null, 'en')).toBe('Does not repeat');
    expect(formatRecurrenceSummary(weekly, 'en')).toBe('Weekly');
    expect(formatRecurrenceSummary({ ...weekly, interval: 2 }, 'en')).toBe(
      'Weekly, every 2'
    );
    expect(formatRecurrenceSummary({ ...weekly, interval: 2 }, 'vi')).toBe(
      'Hàng tuần, mỗi 2'
    );
  });
});
