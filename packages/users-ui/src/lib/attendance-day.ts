import {
  listWorkspaceUserGroupSessions,
  type WorkspaceUserGroupSession,
} from '@tuturuuu/internal-api';
import {
  listAllWorkspaceUserGroups,
  listWorkspaceUserGroupsByIds,
} from '@tuturuuu/internal-api/user-groups';
import type { WorkspaceUserAttendance } from '@tuturuuu/types/primitives/WorkspaceUser';
import { sessionAttendanceDate } from '../components/group-attendance-utils';

/** A mark a person can choose; `null` means not marked. */
export type SelectableAttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | null;

type AttendanceClass = { id: string; name: string };

export interface AttendanceDayRow {
  className: string;
  groupId: string;
  key: string;
  /**
   * `lesson`: any status can be saved. `clear`: a mark without a lesson on a day
   * with several lessons, which can only be removed. `none`: a cancelled lesson.
   */
  editing: 'lesson' | 'clear' | 'none';
  lesson: WorkspaceUserGroupSession | null;
  sessionId: string | null;
  status: SelectableAttendanceStatus;
}

/** The classes a mark belongs to; a single class arrives as an object. */
export function attendanceClasses(
  mark: WorkspaceUserAttendance
): AttendanceClass[] {
  const groups = mark.groups as AttendanceClass | AttendanceClass[] | undefined;
  if (!groups) return [];
  return Array.isArray(groups) ? groups : [groups];
}

/** The person's classes, or only the page's own classes, with that day's lessons. */
export async function loadAttendanceDay({
  date,
  groupIds,
  userId,
  wsId,
}: {
  date: string;
  groupIds?: string[];
  userId: string;
  wsId: string;
}) {
  const classes: AttendanceClass[] = groupIds?.length
    ? await listWorkspaceUserGroupsByIds(wsId, groupIds)
    : await listAllWorkspaceUserGroups(wsId, { userId });
  // Wide enough for every time zone; the lesson's own local date decides.
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const range = {
    from: new Date(midnight - 86_400_000).toISOString(),
    to: new Date(midnight + 2 * 86_400_000).toISOString(),
  };
  const lessons = await Promise.all(
    classes.map(async ({ id }) => {
      const { data } = await listWorkspaceUserGroupSessions(wsId, {
        ...range,
        groupId: id,
        includeCancelled: true,
      });
      return data.filter((lesson) => sessionAttendanceDate(lesson) === date);
    })
  );
  return {
    classes: classes.map(({ id, name }) => ({ id, name })),
    lessons: lessons.flat(),
  };
}

/** One row per class and lesson of the day, each with its own mark. */
export function buildAttendanceDayRows({
  classes,
  lessons,
  marks,
}: {
  classes: AttendanceClass[];
  lessons: WorkspaceUserGroupSession[];
  marks: WorkspaceUserAttendance[];
}): AttendanceDayRow[] {
  const allClasses = new Map(classes.map((group) => [group.id, group]));
  // A mark can belong to a class the person has since left.
  for (const mark of marks) {
    for (const group of attendanceClasses(mark)) {
      if (!allClasses.has(group.id)) allClasses.set(group.id, group);
    }
  }

  const rows: AttendanceDayRow[] = [];
  const unmarkedClasses: AttendanceDayRow[] = [];

  for (const { id: groupId, name: className } of allClasses.values()) {
    const row = (
      sessionId: string | null,
      mark: WorkspaceUserAttendance | undefined,
      overrides: Partial<AttendanceDayRow> = {}
    ): AttendanceDayRow => ({
      className,
      editing: 'lesson',
      groupId,
      key: `${groupId}:${sessionId ?? ''}`,
      lesson: null,
      sessionId,
      status: (mark?.status as SelectableAttendanceStatus) ?? null,
      ...overrides,
    });
    const classMarks = marks.filter((mark) =>
      attendanceClasses(mark).some((group) => group.id === groupId)
    );
    const dayMark = classMarks.find((mark) => !mark.session_id);
    const classLessons = lessons
      .filter((lesson) => lesson.groupId === groupId)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const scheduled = classLessons.filter(
      (lesson) => lesson.status === 'scheduled'
    );
    const markOf = (sessionId: string) =>
      classMarks.find((mark) => mark.session_id === sessionId);

    for (const lesson of classLessons) {
      const mark = markOf(lesson.id);
      if (lesson.status === 'cancelled') {
        if (mark) rows.push(row(lesson.id, mark, { editing: 'none', lesson }));
        continue;
      }
      rows.push(
        row(lesson.id, mark ?? (scheduled.length === 1 ? dayMark : undefined), {
          lesson,
        })
      );
    }
    // Marks on lessons this page could not load, such as a class they left.
    for (const mark of classMarks) {
      if (
        mark.session_id &&
        !classLessons.some((lesson) => lesson.id === mark.session_id)
      )
        rows.push(row(mark.session_id, mark));
    }
    if (dayMark && scheduled.length !== 1) {
      rows.push(
        row(null, dayMark, { editing: scheduled.length ? 'clear' : 'lesson' })
      );
    } else if (!scheduled.length && !classMarks.length) {
      unmarkedClasses.push(row(null, undefined));
    }
  }

  // Without any lesson or mark that day, the person can still be marked.
  return rows.some(({ editing }) => editing === 'lesson')
    ? rows
    : [...rows, ...unmarkedClasses];
}
