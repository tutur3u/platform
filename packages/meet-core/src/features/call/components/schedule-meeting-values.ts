/** Pure helpers for the schedule-a-meeting form. */

export const MIN_MEETING_MINUTES = 15;
const STEP_MINUTES = 15;

/** One hour from now, rounded up to the next quarter hour. */
export function defaultScheduledStart(now = new Date()) {
  const value = new Date(now.getTime() + 60 * 60_000);
  const partialMinute = value.getSeconds() > 0 || value.getMilliseconds() > 0;
  value.setSeconds(0, 0);
  if (partialMinute) value.setMinutes(value.getMinutes() + 1);
  const over = value.getMinutes() % STEP_MINUTES;
  if (over) value.setMinutes(value.getMinutes() + STEP_MINUTES - over);
  return value;
}

/** ISO start and end for a start time and a length, or null when invalid. */
export function scheduleWindow(start: Date, durationMinutes: number) {
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes < MIN_MEETING_MINUTES
  ) {
    return null;
  }
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return { startAt: start.toISOString(), endAt: end.toISOString() };
}

export type ScheduleErrorKey =
  | 'schedule_calendar_forbidden'
  | 'schedule_failed'
  | 'schedule_hosting_restricted'
  | 'schedule_invalid';

/** The message for a failed schedule request, from the server's error code. */
export function scheduleErrorKey(
  error: { code?: string; status: number } | null
): ScheduleErrorKey {
  if (!error) return 'schedule_failed';
  if (error.code === 'CALENDAR_PERMISSION_REQUIRED') {
    return 'schedule_calendar_forbidden';
  }
  if (error.code === 'MEET_CREATION_RESTRICTED') {
    return 'schedule_hosting_restricted';
  }
  if (error.status === 400) return 'schedule_invalid';
  return 'schedule_failed';
}
