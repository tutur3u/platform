interface LessonMark {
  date: string;
  group_id: string;
  session_id: string | null;
}

export interface ScheduledLesson {
  date: string;
  group_id: string;
  id: string;
}

const dayKey = (row: { date: string; group_id: string }) =>
  `${row.group_id}:${row.date}`;

/** Marks without a lesson on days when their class also has a lesson mark. */
export function marksBesideLessonMark<T extends LessonMark>(marks: T[]): T[] {
  const markedDays = new Set(
    marks.filter((mark) => mark.session_id !== null).map(dayKey)
  );
  return marks.filter(
    (mark) => mark.session_id === null && markedDays.has(dayKey(mark))
  );
}

/**
 * Leaves out the marks of one student that do not stand for a lesson of their
 * own. A mark without a lesson counts when the class has no lesson mark that
 * day, or still has a scheduled lesson that day without a mark. The pending
 * tuition SQL function (get_pending_invoices_base_guarded) has the same rule.
 */
export function withoutSupersededMarks<T extends LessonMark>(
  marks: T[],
  lessons: ScheduledLesson[]
): T[] {
  const markedLessons = new Set(marks.map((mark) => mark.session_id));
  const openDays = new Set(
    lessons.filter(({ id }) => !markedLessons.has(id)).map(dayKey)
  );
  const superseded = new Set(
    marksBesideLessonMark(marks).filter((mark) => !openDays.has(dayKey(mark)))
  );
  return marks.filter((mark) => !superseded.has(mark));
}
