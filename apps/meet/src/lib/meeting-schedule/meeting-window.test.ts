import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEETING_DURATION_MS,
  isMeetingInProgress,
  isMeetingUpcoming,
  meetingWindow,
} from './meeting-window';

const START = '2026-12-07T08:00:00.000Z';
const START_MS = Date.parse(START);
const at = (offsetMinutes: number) => START_MS + offsetMinutes * 60_000;

const calendar = (startAt: string, endAt: string) => ({
  id: 'event-1',
  startAt,
  endAt,
});

describe('meetingWindow', () => {
  it('runs from the Calendar start to the Calendar end', () => {
    expect(
      meetingWindow({
        time: '2026-12-01T08:00:00.000Z',
        calendar: calendar(START, '2026-12-07T08:30:00.000Z'),
      })
    ).toEqual({ startMs: START_MS, endMs: at(30) });
  });

  it('lasts the default duration without a Calendar event', () => {
    expect(meetingWindow({ time: START, calendar: null })).toEqual({
      startMs: START_MS,
      endMs: START_MS + DEFAULT_MEETING_DURATION_MS,
    });
  });

  it('lasts the default duration when the Calendar end is not after the start', () => {
    for (const endAt of [START, '2026-12-07T07:00:00.000Z', 'not-a-date']) {
      expect(
        meetingWindow({ time: null, calendar: calendar(START, endAt) })
      ).toEqual({
        startMs: START_MS,
        endMs: START_MS + DEFAULT_MEETING_DURATION_MS,
      });
    }
  });

  it('falls back to the meeting time when the Calendar start is invalid', () => {
    expect(
      meetingWindow({
        time: START,
        calendar: calendar('not-a-date', '2026-12-07T08:15:00.000Z'),
      })
    ).toEqual({
      startMs: START_MS,
      endMs: START_MS + DEFAULT_MEETING_DURATION_MS,
    });
  });

  it('has no window without a usable start', () => {
    expect(meetingWindow({ time: null, calendar: null })).toBeNull();
    expect(meetingWindow({ time: 'not-a-date', calendar: null })).toBeNull();
  });
});

describe('meeting progress', () => {
  const meeting = {
    time: START,
    calendar: calendar(START, '2026-12-07T08:30:00.000Z'),
  };

  it('is upcoming until the end and in progress from start to end', () => {
    const state = (nowMs: number) => [
      isMeetingUpcoming(meeting, nowMs),
      isMeetingInProgress(meeting, nowMs),
    ];
    expect([at(-1), at(0), at(29), at(30)].map(state)).toEqual([
      [true, false],
      [true, true],
      [true, true],
      [false, false],
    ]);
  });

  it('is neither without a usable start', () => {
    const undated = { time: null, calendar: null };
    expect(isMeetingUpcoming(undated, at(0))).toBe(false);
    expect(isMeetingInProgress(undated, at(0))).toBe(false);
  });
});
