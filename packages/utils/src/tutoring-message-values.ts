/** Shown in a parent message when a value cannot be worked out. */
export const TUTORING_VALUE_UNKNOWN = 'Chưa xác định';

/** The class-session fields that decide a student's official class time. */
export interface TutoringClassTimeSession {
  endTimezone?: string | null;
  endsAt: string;
  source?: string | null;
  startTimezone: string;
  startsAt: string;
  status: string;
}

const WEEKDAY_LABELS = [
  'Chủ nhật',
  'thứ 2',
  'thứ 3',
  'thứ 4',
  'thứ 5',
  'thứ 6',
  'thứ 7',
];

const SHORT_WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** The shift rule fields ("Giờ học đặc biệt") behind an official schedule. */
export interface TutoringShiftScheduleRule {
  classEndTime?: string;
  classStartTime: string;
  classWeekdays?: number[];
  durationMinutes: number;
  label?: string;
  tutoringStartTime: string;
  weekdays: number[];
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function parseClock(value: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatClock(totalMinutes: number) {
  const minutes = ((totalMinutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** `15:15` for 45 minutes becomes `15:15-16:00`; the start alone if unreadable. */
export function formatTutoringTimeRange(
  startTime: string,
  durationMinutes: number
) {
  const start = parseClock(startTime);
  if (start === null) return startTime.slice(0, 5);
  return `${formatClock(start)}-${formatClock(start + durationMinutes)}`;
}

/**
 * Vietnamese weekday of a `YYYY-MM-DD` date: `thứ 2` to `thứ 7`, `Chủ nhật`;
 * "Chưa xác định" for anything that is not a real date.
 */
export function getTutoringWeekdayLabel(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return TUTORING_VALUE_UNKNOWN;
  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  const value = new Date(Date.UTC(year, month - 1, day));
  // A rolled-over date such as 2026-02-31 is not a date.
  if (value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day)
    return TUTORING_VALUE_UNKNOWN;
  return WEEKDAY_LABELS[value.getUTCDay()] ?? TUTORING_VALUE_UNKNOWN;
}

/** `YYYY-MM-DD` to `DD/MM/YYYY`; anything else is returned unchanged. */
export function formatTutoringDate(date: string) {
  const [year, month, day] = date.split('-');
  if (!(year && month && day)) return date;
  return `${day}/${month}/${year}`;
}

function zonedParts(timestamp: string, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      month: '2-digit',
      timeZone,
      year: 'numeric',
    }).formatToParts(new Date(timestamp));
    const part = (type: string) =>
      parts.find((item) => item.type === type)?.value;
    return {
      date: `${part('year')}-${part('month')}-${part('day')}`,
      time: `${part('hour')}:${part('minute')}`,
    };
  } catch {
    return null;
  }
}

/**
 * Class sessions imported from date-only legacy schedules. The import had no
 * class time and stored 07:00-08:00 to fill the required columns.
 */
const LEGACY_DATE_ONLY_SOURCES = new Set([
  'legacy_classes.sessions',
  'legacy_workspace_user_groups.sessions',
]);
const LEGACY_PLACEHOLDER_RANGE = '07:00-08:00';

/**
 * The student's official class time for a tutoring date, as `HH:MM-HH:MM` in
 * the class session's own time zone. With no class that day it is the next
 * scheduled class after the tutoring time with its date appended; with none at
 * all, "Chưa xác định". A legacy session still on its placeholder time marks a
 * class day whose time is unknown, so its time is never shown. Editing a legacy
 * session keeps its source, so the time has to match as well.
 */
export function selectTutoringClassTime(
  sessions: TutoringClassTimeSession[],
  sessionDate: string,
  startTime: string,
  sameDayOnly = false
) {
  const tutoringClock = formatClock(parseClock(startTime) ?? 0);
  const classes = sessions
    .filter((session) => session.status === 'scheduled')
    .map((session) => {
      const start = zonedParts(session.startsAt, session.startTimezone);
      const end = zonedParts(
        session.endsAt,
        session.endTimezone || session.startTimezone
      );
      if (!(start && end)) return null;
      const range = `${start.time}-${end.time}`;
      return {
        date: start.date,
        isPlaceholder:
          LEGACY_DATE_ONLY_SOURCES.has(session.source ?? '') &&
          range === LEGACY_PLACEHOLDER_RANGE,
        range,
        sortKey: `${start.date}T${start.time}`,
      };
    })
    .filter((item) => item !== null)
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const timed = classes.filter((item) => !item.isPlaceholder);
  const untimedDates = classes
    .filter((item) => item.isPlaceholder)
    .map((item) => item.date);

  const sameDay = timed.find((item) => item.date === sessionDate);
  if (sameDay) return sameDay.range;
  if (sameDayOnly || untimedDates.includes(sessionDate))
    return TUTORING_VALUE_UNKNOWN;

  const tutoringKey = `${sessionDate}T${tutoringClock}`;
  const next = timed.find((item) => item.sortKey > tutoringKey);
  if (!next) return TUTORING_VALUE_UNKNOWN;
  // An untimed class comes first, so `next` is not the next class.
  if (untimedDates.some((date) => date > sessionDate && date < next.date))
    return TUTORING_VALUE_UNKNOWN;
  return `${next.range} ngày ${formatTutoringDate(next.date)}`;
}

/** Whether the class meets on the date; a placeholder time still counts. */
export function hasTutoringClassOn(
  sessions: TutoringClassTimeSession[],
  sessionDate: string
) {
  return sessions.some(
    (session) =>
      session.status === 'scheduled' &&
      zonedParts(session.startsAt, session.startTimezone)?.date === sessionDate
  );
}

/**
 * The official schedule from the workspace's shift rules, written as the
 * settings list shows it but without the shift name: `18:00–19:30 · T2, T4,
 * T6`. The shift assigned to the class is used. The tutoring weekday and time
 * must fit it, unless they fit no shift at all, as for a moved session.
 * Without an assignment it is the one shift that fits the slot, so the caller
 * must first know that the class meets that day. Anything else, such as an
 * assignment to a removed shift, is "Chưa xác định": staff then fill in the
 * schedule.
 */
export function selectTutoringShiftSchedule(
  rules: TutoringShiftScheduleRule[],
  session: {
    assignedShift?: string;
    date: string;
    durationMinutes: number;
    startTime: string;
  }
) {
  const weekday = WEEKDAY_LABELS.indexOf(getTutoringWeekdayLabel(session.date));
  const start = parseClock(session.startTime);
  const fitting = rules.filter(
    (rule) =>
      rule.weekdays.includes(weekday) &&
      parseClock(rule.tutoringStartTime) === start &&
      rule.durationMinutes === session.durationMinutes
  );
  // An assignment can name a shift that was renamed or removed since. The class
  // had other hours then, so a shift that merely fits the slot is no answer.
  const assigned = rules.filter((rule) => rule.label === session.assignedShift);
  const candidates = !session.assignedShift
    ? fitting
    : fitting.length
      ? fitting.filter((rule) => assigned.includes(rule))
      : assigned;
  const [shift] = candidates;
  if (!shift || candidates.length > 1) return TUTORING_VALUE_UNKNOWN;

  const hours = shift.classEndTime
    ? `${shift.classStartTime}–${shift.classEndTime}`
    : shift.classStartTime;
  const days = shift.classWeekdays
    ?.map((day) => SHORT_WEEKDAY_LABELS[day])
    .join(', ');
  return days ? `${hours} · ${days}` : hours;
}
