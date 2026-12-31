import type { NewGoogleEvent } from '../data/calendar-add-api';
import {
  type CalendarDay,
  compareCalendarDays,
  dayToWallStart,
  makeWallDateTime,
  type WallDateTime,
  wallDateTimeInZone,
  wallDateTimeToUtc,
  wallToEpochPseudoMs,
} from '../logic/calendar';

/** What the person typed. The times are wall times of the draft's zone. */
export interface EventDraft {
  readonly title: string;
  readonly location: string;
  readonly description: string;
  readonly start: WallDateTime;
  readonly end: WallDateTime;
  readonly timeZone: string;
  /** The calendar it goes to; null until one is chosen. */
  readonly connectionId: string | null;
}

export type DraftTimeProblem =
  | 'endBeforeStart'
  | 'tooLong'
  /** The clocks skip this time on that day. */
  | 'startSkipped'
  | 'endSkipped';

const HOUR_MS = 60 * 60_000;
/** The longest event that the server accepts. */
const MAX_LENGTH_MS = 31 * 24 * HOUR_MS;
const MORNING = 9;

const addMs = (wall: WallDateTime, ms: number): WallDateTime => {
  const date = new Date(wallToEpochPseudoMs(wall) + ms);
  return makeWallDateTime(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes()
  );
};

/** One hour on `day`: from the next full hour today, or else in the morning. */
export function newDraft(
  day: CalendarDay,
  now: Date,
  timeZone: string
): EventDraft {
  const wallNow = wallDateTimeInZone(now, timeZone);
  const start =
    compareCalendarDays(day, wallNow) === 0
      ? addMs({ ...wallNow, minute: 0 }, HOUR_MS)
      : { ...dayToWallStart(day), hour: MORNING };
  return {
    title: '',
    location: '',
    description: '',
    start,
    end: addMs(start, HOUR_MS),
    timeZone,
    connectionId: null,
  };
}

/** Moves the start; the event keeps its length. */
export function withStart(draft: EventDraft, start: WallDateTime): EventDraft {
  const length =
    wallToEpochPseudoMs(draft.end) - wallToEpochPseudoMs(draft.start);
  return {
    ...draft,
    start,
    end: length > 0 ? addMs(start, length) : draft.end,
  };
}

function instantOf(wall: WallDateTime, timeZone: string): Date | null {
  try {
    return wallDateTimeToUtc(wall, timeZone);
  } catch {
    return null;
  }
}

export function timeProblemOf({
  start,
  end,
  timeZone,
}: EventDraft): DraftTimeProblem | null {
  const from = instantOf(start, timeZone);
  if (!from) return 'startSkipped';
  const to = instantOf(end, timeZone);
  if (!to) return 'endSkipped';
  const length = to.getTime() - from.getTime();
  if (length <= 0) return 'endBeforeStart';
  return length > MAX_LENGTH_MS ? 'tooLong' : null;
}

/** Null while something is missing that the server needs. */
export function requestOf(
  draft: EventDraft,
  requestId: string
): NewGoogleEvent | null {
  const title = draft.title.trim();
  const from = instantOf(draft.start, draft.timeZone);
  const to = instantOf(draft.end, draft.timeZone);
  if (!title || !draft.connectionId || !from || !to || timeProblemOf(draft)) {
    return null;
  }
  return {
    requestId,
    connectionId: draft.connectionId,
    title,
    description: draft.description.trim(),
    location: draft.location.trim(),
    start_at: from.toISOString(),
    end_at: to.toISOString(),
  };
}

/** `9:30`, `09.30` and `0930` are the same time; null when it is none. */
export function parseTime(
  text: string
): Pick<WallDateTime, 'hour' | 'minute'> | null {
  const match = /^(\d{1,2})(?:[:.h ]?(\d{2}))?$/u.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}
