import { describe, expect, it } from 'vitest';
import { calendarDay, meetingTime, relativeTime } from './relative-time';

const now = new Date(2026, 11, 4, 2, 30).getTime();
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m, d, h, min).toISOString();

describe('relativeTime', () => {
  it('counts minutes and hours within the same day', () => {
    expect(relativeTime(at(2026, 11, 4, 2, 29), now, 'en')).toBe(
      '1 minute ago'
    );
    expect(relativeTime(at(2026, 11, 4, 0, 30), now, 'en')).toBe('2 hours ago');
    expect(relativeTime(new Date(now).toISOString(), now, 'en')).toBe('now');
  });

  it('counts calendar days, so late last night is yesterday', () => {
    expect(relativeTime(at(2026, 11, 3, 23, 0), now, 'en')).toBe('yesterday');
    // 30 hours earlier is two calendar days back, not "yesterday".
    expect(relativeTime(at(2026, 11, 2, 20, 30), now, 'en')).toBe('2 days ago');
    expect(relativeTime(at(2026, 11, 3, 23, 0), now, 'vi')).toBe('hôm qua');
  });

  it('switches to weeks, months and years for older edits', () => {
    expect(relativeTime(at(2026, 10, 20, 12), now, 'en')).toBe('2 weeks ago');
    expect(relativeTime(at(2026, 8, 1, 12), now, 'en')).toBe('3 months ago');
    expect(relativeTime(at(2024, 11, 1, 12), now, 'en')).toBe('2 years ago');
  });
});

describe('time zones', () => {
  const instant = Date.parse('2026-12-04T17:30:00Z');
  const lateEvening = '2026-12-04T15:30:00Z';

  it('counts calendar days in the given zone', () => {
    expect(calendarDay(instant, 'Asia/Ho_Chi_Minh')).toBe(
      calendarDay(instant, 'UTC') + 1
    );
    expect(relativeTime(lateEvening, instant, 'en', 'UTC')).toBe('2 hours ago');
    expect(relativeTime(lateEvening, instant, 'en', 'Asia/Ho_Chi_Minh')).toBe(
      'yesterday'
    );
  });

  it('formats meeting times in the given zone', () => {
    const at = '2026-12-04T07:02:00Z';
    expect(meetingTime(at, 'en', 'UTC')).toContain('7:02');
    expect(meetingTime(at, 'en', 'Asia/Ho_Chi_Minh')).toContain('2:02');
  });
});
