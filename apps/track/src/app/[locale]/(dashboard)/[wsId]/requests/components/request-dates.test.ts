import { describe, expect, it } from 'vitest';
import {
  formatRequestDate,
  formatRequestDateTime,
  formatRequestDayTime,
  formatRequestTimeAgo,
} from './request-dates';

// Built from local parts, so the expected text holds in any time zone.
const afternoon = new Date(2026, 2, 5, 14, 7);

// Some ICU versions put a narrow no-break space before AM and PM.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('request dates', () => {
  it('formats a day', () => {
    expect(formatRequestDate(afternoon, 'en')).toBe('Mar 5, 2026');
    expect(formatRequestDate(afternoon, 'vi')).toBe('5 thg 3, 2026');
  });

  it('formats a day with its local time', () => {
    const english = plain(formatRequestDateTime(afternoon, 'en'));
    const vietnamese = plain(formatRequestDateTime(afternoon, 'vi'));

    expect(english).toBe('Mar 5, 2026, 2:07 PM');
    expect(vietnamese).toContain('14:07');
    expect(vietnamese).toContain('5 thg 3, 2026');
  });

  it('leaves the year out of a recent time', () => {
    const vietnamese = plain(formatRequestDayTime(afternoon, 'vi'));

    expect(plain(formatRequestDayTime(afternoon, 'en'))).toBe('Mar 5, 2:07 PM');
    expect(vietnamese).toContain('14:07');
    expect(vietnamese).toContain('5 thg 3');
    expect(vietnamese).not.toContain('2026');
  });

  it('reads a timestamp from the server', () => {
    expect(formatRequestDateTime(afternoon.toISOString(), 'vi')).toBe(
      formatRequestDateTime(afternoon, 'vi')
    );
  });
});

describe('formatRequestTimeAgo', () => {
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const ago = (elapsed: number, locale: string) =>
    formatRequestTimeAgo(
      new Date(afternoon.getTime() - elapsed),
      locale,
      'just now',
      afternoon
    );

  it.each([
    [minute, '1 minute ago', '1 phút trước'],
    [44 * minute, '44 minutes ago', '44 phút trước'],
    [45 * minute, '1 hour ago', '1 giờ trước'],
    [5 * hour, '5 hours ago', '5 giờ trước'],
    [day, '1 day ago', '1 ngày trước'],
    [3 * day, '3 days ago', '3 ngày trước'],
    [30 * day, '1 month ago', '1 tháng trước'],
    [90 * day, '3 months ago', '3 tháng trước'],
    [365 * day, '1 year ago', '1 năm trước'],
    [730 * day, '2 years ago', '2 năm trước'],
  ])('describes %d ms', (elapsed, english, vietnamese) => {
    expect(ago(elapsed, 'en')).toBe(english);
    expect(ago(elapsed, 'vi')).toBe(vietnamese);
  });

  it('uses the given words under a minute or for a slow clock', () => {
    expect(ago(minute - 1, 'vi')).toBe('just now');
    expect(ago(-5 * minute, 'vi')).toBe('just now');
  });
});
