import type { ArtifactRow } from '../mira-artifact-data';
import { calendarDayRows } from '../mira-schedule-utils';

const DAY_MS = 86_400_000;

function startOfDay(date: Date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

export type AgendaEvent = ArtifactRow & {
  date: string;
  endDate: string;
  state: 'past' | 'now' | 'next' | 'later';
};

/** Today's events in order. "Next" marks every event with the next start. */
export function todayAgenda(rows: ArtifactRow[], now: Date) {
  const time = now.getTime();
  const today = calendarDayRows(rows, [startOfDay(now)]).sort(
    (a, b) => Date.parse(a.date) - Date.parse(b.date)
  );
  const timed = today.filter((row) => !row.allDay);
  const nextStart = timed.find((row) => Date.parse(row.date) > time)?.date;
  return {
    allDay: today.filter((row) => row.allDay),
    timed: timed.map((row): AgendaEvent => {
      const state =
        Date.parse(row.endDate) <= time
          ? 'past'
          : Date.parse(row.date) <= time
            ? 'now'
            : row.date === nextStart
              ? 'next'
              : 'later';
      return { ...row, state };
    }),
  };
}

export type TaskDue =
  | { kind: 'late'; days: number }
  | { kind: 'today' | 'tomorrow' | 'date' };

/** How a task's due time reads today, counted in calendar days. */
export function taskDue(date: string | undefined, now: Date): TaskDue | null {
  const due = date ? new Date(date) : null;
  if (!due || Number.isNaN(due.getTime())) return null;
  // Rounded, because a day is 23 or 25 hours long when the clocks change.
  const days = Math.round(
    (startOfDay(due).getTime() - startOfDay(now).getTime()) / DAY_MS
  );
  if (due.getTime() < now.getTime())
    return { kind: 'late', days: Math.abs(days) };
  return { kind: days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'date' };
}
