import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import {
  formatDayHeading,
  formatLongDay,
  formatMonth,
  formatShortDate,
  formatShortDateTime,
  formatShortWeekday,
  formatTime,
  formatWeek,
  getSessionGroupKey,
} from './session-dates';

const VIETNAM = 'Asia/Ho_Chi_Minh';
const NEW_YORK = 'America/New_York';
const ENGLISH_NAMES =
  /Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|AM|PM/;

describe('getSessionGroupKey', () => {
  // 00:30 on 1 January in Vietnam, 12:30 on 31 December in New York.
  const nearMidnight = { firstStartTime: '2026-12-31T17:30:00.000Z' };

  it('uses the day in the time zone of the person', () => {
    expect(getSessionGroupKey(nearMidnight, 'week', VIETNAM)).toBe(
      '2027-01-01'
    );
    expect(getSessionGroupKey(nearMidnight, 'week', NEW_YORK)).toBe(
      '2026-12-31'
    );
  });

  it('prefers the day the stack is shown under', () => {
    const stack = { ...nearMidnight, displayDate: '2027-01-02' };

    expect(getSessionGroupKey(stack, 'day', VIETNAM)).toBe('2027-01-02');
    expect(getSessionGroupKey(stack, 'week', VIETNAM)).toBe('2027-01-02');
  });

  it('uses the Monday of the week in the month view', () => {
    expect(getSessionGroupKey(nearMidnight, 'month', VIETNAM)).toBe(
      '2026-12-28'
    );
    // 00:30 on Monday in Vietnam is still Sunday in New York.
    const mondayNight = { firstStartTime: '2026-12-20T17:30:00.000Z' };
    expect(getSessionGroupKey(mondayNight, 'month', VIETNAM)).toBe(
      '2026-12-21'
    );
    expect(getSessionGroupKey(mondayNight, 'month', NEW_YORK)).toBe(
      '2026-12-14'
    );
  });
});

describe('dates in English', () => {
  it('writes days, weeks and months', () => {
    expect(formatDayHeading('2026-12-23', 'en')).toBe(
      'Wednesday, December 23, 2026'
    );
    expect(formatLongDay('2026-12-23', 'en')).toBe('December 23, 2026');
    expect(formatMonth('2026-12-23', 'en')).toBe('December 2026');
    expect(formatShortWeekday('2026-12-23', 'en')).toBe('Wed');
    expect(formatWeek('2026-12-21', 'en')).toBe('Dec 21 - Dec 27');
    expect(formatWeek('2026-12-28', 'en', { withYear: true })).toBe(
      'Dec 28 - Jan 3, 2027'
    );
  });

  it('writes times in the time zone of the person', () => {
    const start = dayjs('2026-12-31T17:30:00.000Z');

    expect(formatShortDate(start, 'en', VIETNAM)).toBe('Jan 1');
    expect(formatShortDate(start, 'en', NEW_YORK)).toBe('Dec 31');
    expect(formatShortDate(start, 'en', VIETNAM, { withYear: true })).toBe(
      'Jan 1, 2027'
    );
    expect(formatTime(start, 'en', NEW_YORK)).toMatch(/^12:30\sPM$/);
    expect(formatShortDateTime(start, 'en', NEW_YORK)).toMatch(
      /^Dec 31, 12:30\sPM$/
    );
  });
});

describe('dates in Vietnamese', () => {
  it('writes days, weeks and months', () => {
    const heading = formatDayHeading('2026-12-23', 'vi');
    expect(heading).toContain('Thứ Tư');
    expect(heading).toMatch(/23 tháng 12/i);
    expect(formatLongDay('2026-12-23', 'vi')).toMatch(/23 tháng 12/i);
    expect(formatMonth('2026-12-23', 'vi')).toMatch(/tháng 12/i);
    expect(formatWeek('2026-12-28', 'vi')).toMatch(/28 thg 12 - 3 thg 1/);

    const texts = [
      heading,
      formatMonth('2026-12-23', 'vi'),
      formatShortWeekday('2026-12-23', 'vi'),
      formatWeek('2026-12-28', 'vi', { withYear: true }),
    ];
    for (const text of texts) expect(text).not.toMatch(ENGLISH_NAMES);
  });

  it('writes times in the time zone of the person', () => {
    const start = dayjs('2026-12-23T10:00:00.000Z');

    expect(formatTime(start, 'vi', VIETNAM)).toBe('17:00');
    expect(formatShortDateTime(start, 'vi', VIETNAM)).toMatch(
      /^23 thg 12, 17:00$/
    );
  });
});
