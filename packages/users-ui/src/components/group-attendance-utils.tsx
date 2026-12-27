import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import type {
  AttendanceEntry,
  AttendanceMember,
  AttendanceStatus,
} from './group-attendance-member-card';

const DEFAULT_ATTENDANCE_TIMEZONE = 'Asia/Ho_Chi_Minh';

export interface AttendanceRow {
  notes: string | null;
  session_id?: string | null;
  status: string;
  user_id: string;
}

export function buildAttendanceMap(
  rows: AttendanceRow[],
  sessionId?: string | null
) {
  const result: Record<string, AttendanceEntry> = {};
  const legacyRows = rows.filter((row) => !row.session_id);
  const selectedRows = sessionId
    ? rows.filter((row) => row.session_id === sessionId)
    : [];

  for (const row of [...legacyRows, ...selectedRows]) {
    result[row.user_id] = {
      note: row.notes || '',
      status: row.status as AttendanceStatus,
    };
  }

  return result;
}

/**
 * The reloaded members have no phone number for some viewers. Those members
 * keep the number that the page was opened with.
 */
export function keepInitialPhones(
  members: AttendanceMember[],
  initialMembers: AttendanceMember[]
) {
  const phones = new Map(
    initialMembers.map((member) => [member.id, member.phone])
  );
  return members.map((member) =>
    member.phone === undefined
      ? { ...member, phone: phones.get(member.id) }
      : member
  );
}

export function getAttendanceMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function localIsoDate(
  date: Date,
  timezone = DEFAULT_ATTENDANCE_TIMEZONE
) {
  const format = (timeZone: string) => {
    const parts = new Intl.DateTimeFormat('en', {
      day: '2-digit',
      month: '2-digit',
      timeZone,
      year: 'numeric',
    }).formatToParts(date);
    const values = new Map(parts.map((part) => [part.type, part.value]));
    return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
  };

  try {
    return format(timezone);
  } catch {
    return format(DEFAULT_ATTENDANCE_TIMEZONE);
  }
}

export function sessionAttendanceDate(session: WorkspaceUserGroupSession) {
  return localIsoDate(
    new Date(session.startsAt),
    session.startTimezone || DEFAULT_ATTENDANCE_TIMEZONE
  );
}

const OPENS_BEFORE_START_MS = 30 * 60 * 1000;

/**
 * The one lesson a day clearly means, or null when a person has to choose.
 * Among several lessons that are not cancelled, only today's can be clear:
 * the single one that runs now, counted from 30 minutes before its start.
 */
export function pickClearLesson(
  lessons: WorkspaceUserGroupSession[],
  {
    date,
    now,
    workspaceTimezone = DEFAULT_ATTENDANCE_TIMEZONE,
  }: { date: string; now: Date; workspaceTimezone?: string }
) {
  // The only lesson of a day opens even when cancelled, to show its history.
  if (lessons.length === 1) return lessons[0]!;

  const held = lessons.filter((lesson) => lesson.status !== 'cancelled');
  if (held.length === 1) return held[0]!;
  if (date !== localIsoDate(now, workspaceTimezone)) return null;

  const time = now.getTime();
  const running = held.filter(
    (lesson) =>
      time >= new Date(lesson.startsAt).getTime() - OPENS_BEFORE_START_MS &&
      time <= new Date(lesson.endsAt).getTime()
  );
  return running.length === 1 ? running[0]! : null;
}

export function formatSessionTimeRange(
  session: WorkspaceUserGroupSession,
  locale: string
) {
  const start = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: session.startTimezone || 'Asia/Ho_Chi_Minh',
  });
  const end = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone:
      session.endTimezone || session.startTimezone || 'Asia/Ho_Chi_Minh',
  });
  return `${start.format(new Date(session.startsAt))} - ${end.format(new Date(session.endsAt))}`;
}

/**
 * Cancelled sessions remain useful as immutable attendance history once their
 * local date arrives. Future cancellations and occurrences beyond their
 * recurrence end are obsolete rows left behind by a schedule change and must
 * not appear as attendance classes.
 */
export function filterAttendanceSessions(
  sessions: WorkspaceUserGroupSession[],
  asOf = new Date()
) {
  return sessions.filter((session) => {
    if (session.status !== 'cancelled') return true;

    const recurrenceUntilDate = session.recurrence?.untilDate;
    if (
      recurrenceUntilDate &&
      session.recurrenceInstanceDate &&
      session.recurrenceInstanceDate > recurrenceUntilDate
    ) {
      return false;
    }

    const timezone = session.startTimezone || DEFAULT_ATTENDANCE_TIMEZONE;
    return sessionAttendanceDate(session) <= localIsoDate(asOf, timezone);
  });
}

export function attendanceSessionsByDate(
  sessions: WorkspaceUserGroupSession[]
) {
  const map = new Map<string, WorkspaceUserGroupSession[]>();
  for (const session of sessions) {
    const key = sessionAttendanceDate(session);
    const list = map.get(key) ?? [];
    list.push(session);
    map.set(key, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }
  return map;
}

export function attendanceSessionRange(date: Date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  return {
    from: new Date(year, month, -6).toISOString(),
    to: new Date(year, month + 1, 8).toISOString(),
  };
}

export function attendanceSessionsQueryKey(
  wsId: string,
  groupId: string,
  range: { from: string; to: string }
) {
  return [
    'workspace-user-group-sessions',
    wsId,
    'attendance',
    groupId,
    range.from,
    range.to,
  ] as const;
}
