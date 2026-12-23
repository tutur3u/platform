import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type ClassAttendanceEntry = {
  date: string;
  notes?: string;
  session_id?: string | null;
  status: 'PRESENT' | 'ABSENT' | 'LATE' | 'NONE';
  user_id: string;
};

export type ClassAttendanceProblem = {
  code:
    | 'ATTENDANCE_INVALID_LESSON'
    | 'ATTENDANCE_LESSON_REQUIRED'
    | 'ATTENDANCE_MIXED_DATES';
  message: string;
};

type Scope = { groupId: string; sbAdmin: TypedSupabaseClient; wsId: string };

const DAY_MS = 86_400_000;

/** The class's scheduled lessons on a day, each in its own time zone. */
export async function listScheduledLessonIds(
  { groupId, sbAdmin, wsId }: Scope,
  date: string
) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  // A local day starts up to 14 hours before and ends up to 36 hours after
  // that day's 00:00 UTC. The local date below makes the exact choice.
  const { data, error } = await sbAdmin
    .schema('private')
    .from('workspace_user_group_sessions')
    .select('id, starts_at, start_timezone')
    .eq('ws_id', wsId)
    .eq('group_id', groupId)
    .eq('status', 'scheduled')
    .gte('starts_at', new Date(midnight - DAY_MS).toISOString())
    .lt('starts_at', new Date(midnight + 2 * DAY_MS).toISOString());
  if (error) throw error;

  return (data ?? [])
    .filter(
      (lesson) =>
        new Date(lesson.starts_at).toLocaleDateString('en-CA', {
          timeZone: lesson.start_timezone,
        }) === date
    )
    .map(({ id }) => id);
}

/** A save without notes keeps the note the mark already has. */
async function keepExistingNotes(
  { groupId, sbAdmin }: Scope,
  date: string,
  entries: ClassAttendanceEntry[]
) {
  const isMissing = (entry: ClassAttendanceEntry) =>
    entry.notes === undefined && entry.status !== 'NONE';
  const userIds = entries.filter(isMissing).map(({ user_id }) => user_id);
  if (!userIds.length) return entries;

  const { data, error } = await sbAdmin
    .from('user_group_attendance')
    .select('user_id, session_id, notes')
    .eq('group_id', groupId)
    .eq('date', date)
    .in('user_id', [...new Set(userIds)]);
  if (error) throw error;

  return entries.map((entry) => {
    if (!isMissing(entry)) return entry;
    const marks = (data ?? []).filter((mark) => mark.user_id === entry.user_id);
    const mark =
      marks.find(({ session_id }) => session_id === entry.session_id) ??
      marks.find(({ session_id }) => session_id === null);
    return { ...entry, notes: mark?.notes ?? '' };
  });
}

function assignLessons(entries: ClassAttendanceEntry[], lessonIds: string[]) {
  const onlyLesson = lessonIds.length === 1 ? lessonIds[0]! : null;
  const named = new Set(
    entries.filter((entry) => entry.session_id).map(({ user_id }) => user_id)
  );
  const assigned: ClassAttendanceEntry[] = [];
  const cleared = new Set<string>();
  const clearDay = (entry: ClassAttendanceEntry) => {
    if (cleared.has(entry.user_id)) return;
    cleared.add(entry.user_id);
    assigned.push({ ...entry, session_id: null, status: 'NONE' });
  };

  for (const entry of entries) {
    if (!onlyLesson) {
      if (!entry.session_id && lessonIds.length && entry.status !== 'NONE')
        return null;
      assigned.push({ ...entry, session_id: entry.session_id ?? null });
      continue;
    }
    if (entry.status === 'NONE') clearDay(entry);
    // The same save also names the lesson, and that choice wins.
    if (!entry.session_id && named.has(entry.user_id)) continue;
    assigned.push({ ...entry, session_id: onlyLesson });
  }
  return assigned;
}

/**
 * Saves one class day of attendance. A mark that names no lesson goes on the
 * day's only lesson and is refused when the day has several. A day without a
 * scheduled lesson still takes a mark for the day itself. Clearing a day's only
 * lesson also clears the day's mark without a lesson, so it cannot come back.
 *
 * The caller checks permissions. Returns the problem, or null once saved.
 */
export async function saveClassAttendance({
  actorAuthUid,
  entries,
  ...scope
}: Scope & {
  actorAuthUid?: string | null;
  entries: ClassAttendanceEntry[];
}): Promise<ClassAttendanceProblem | null> {
  const date = entries[0]?.date;
  if (!date) return null;
  if (entries.some((entry) => entry.date !== date)) {
    return {
      code: 'ATTENDANCE_MIXED_DATES',
      message: 'Save attendance for one day at a time',
    };
  }

  const lessonIds = await listScheduledLessonIds(scope, date);
  if (
    entries.some(
      ({ session_id }) => session_id && !lessonIds.includes(session_id)
    )
  ) {
    return {
      code: 'ATTENDANCE_INVALID_LESSON',
      message: 'Invalid attendance session',
    };
  }

  const assigned = assignLessons(entries, lessonIds);
  if (!assigned) {
    return {
      code: 'ATTENDANCE_LESSON_REQUIRED',
      message: 'This class has several lessons that day. Choose one.',
    };
  }

  const payload = await keepExistingNotes(scope, date, assigned);
  const { error } = await scope.sbAdmin
    .schema('private')
    .rpc('admin_save_user_group_attendance_with_audit_actor', {
      p_actor_auth_uid: actorAuthUid ?? undefined,
      p_date: date,
      p_group_id: scope.groupId,
      p_payload: payload,
      p_ws_id: scope.wsId,
    });
  if (error) throw error;
  return null;
}
