import type { ScheduledMeeting } from './types';

/** How long a meeting without a valid Calendar end is assumed to last. */
export const DEFAULT_MEETING_DURATION_MS = 60 * 60 * 1000;

function instantMs(value: string | null | undefined) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * When a meeting runs: from its Calendar start (or its time) to its Calendar
 * end, or for the default duration when the end is missing or not after the
 * start. Null when the meeting has no usable start.
 */
export function meetingWindow(
  meeting: Pick<ScheduledMeeting, 'time' | 'calendar'>
): { startMs: number; endMs: number } | null {
  const calendarStart = instantMs(meeting.calendar?.startAt);
  const startMs = calendarStart ?? instantMs(meeting.time);
  if (startMs === null) return null;
  const calendarEnd =
    calendarStart === null ? null : instantMs(meeting.calendar?.endAt);
  const endMs =
    calendarEnd !== null && calendarEnd > startMs
      ? calendarEnd
      : startMs + DEFAULT_MEETING_DURATION_MS;
  return { startMs, endMs };
}

/** A meeting stays upcoming until it ends. */
export function isMeetingUpcoming(
  meeting: Pick<ScheduledMeeting, 'time' | 'calendar'>,
  nowMs: number
) {
  const window = meetingWindow(meeting);
  return window !== null && window.endMs > nowMs;
}

/** A meeting is in progress from its start until it ends. */
export function isMeetingInProgress(
  meeting: Pick<ScheduledMeeting, 'time' | 'calendar'>,
  nowMs: number
) {
  const window = meetingWindow(meeting);
  return window !== null && window.startMs <= nowMs && nowMs < window.endMs;
}
