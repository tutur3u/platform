import { describe, expect, it } from 'vitest';
import {
  defaultScheduledStart,
  scheduleErrorKey,
  scheduleWindow,
} from './schedule-meeting-values';

describe('schedule meeting values', () => {
  it('defaults to the next quarter hour at least an hour away', () => {
    for (const minute of [0, 1, 14, 15, 44, 59]) {
      const now = new Date(2026, 11, 6, 13, minute, 30);
      const start = defaultScheduledStart(now);
      expect(start.getTime() - now.getTime()).toBeGreaterThanOrEqual(
        60 * 60_000
      );
      expect(start.getTime() - now.getTime()).toBeLessThan(75 * 60_000);
      expect(start.getMinutes() % 15).toBe(0);
      expect(start.getSeconds()).toBe(0);
    }
  });

  it('ends exactly the chosen length after the start', () => {
    const start = new Date('2026-12-06T07:00:00.000Z');
    expect(scheduleWindow(start, 30)).toEqual({
      startAt: '2026-12-06T07:00:00.000Z',
      endAt: '2026-12-06T07:30:00.000Z',
    });
  });

  it('accepts 15 minutes and rejects shorter lengths and invalid dates', () => {
    const start = new Date('2026-12-06T07:00:00.000Z');
    expect(scheduleWindow(start, 15)).toEqual({
      startAt: '2026-12-06T07:00:00.000Z',
      endAt: '2026-12-06T07:15:00.000Z',
    });
    expect(scheduleWindow(start, 14)).toBeNull();
    expect(scheduleWindow(start, Number.NaN)).toBeNull();
    expect(scheduleWindow(new Date('invalid'), 30)).toBeNull();
  });

  it('maps server refusals to specific messages', () => {
    expect(
      scheduleErrorKey({ code: 'CALENDAR_PERMISSION_REQUIRED', status: 403 })
    ).toBe('schedule_calendar_forbidden');
    expect(
      scheduleErrorKey({ code: 'MEET_CREATION_RESTRICTED', status: 403 })
    ).toBe('schedule_hosting_restricted');
    expect(scheduleErrorKey({ status: 400 })).toBe('schedule_invalid');
    expect(scheduleErrorKey({ status: 500 })).toBe('schedule_failed');
    expect(scheduleErrorKey(null)).toBe('schedule_failed');
  });
});
