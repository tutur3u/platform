// Mirrors apps/mobile/lib/features/tasks_boards/utils/task_due_dates.dart, utils/task_list_date_groups.dart, view/task_board_detail_page_list_view_chip_widgets.dart, and view/task_board_detail_page_utils.dart

import {
  addCalendarDays as sharedAddCalendarDays,
  calendarDayDiff as sharedCalendarDayDiff,
  compareCalendarDates,
  getZonedParts,
  resolveWallTimeToUtcMs,
} from '../../shared/zonedTime';
import {
  listCompletesWork,
  listSuppressesDeadlines,
  type CalendarDay,
  type TaskBoardList,
  type TaskBoardTask,
} from './types';

export type TaskDueDateKind = 'overdue' | 'today' | 'tomorrow' | 'later';

export interface TaskDueDateLabel {
  readonly kind: TaskDueDateKind;
  readonly day: CalendarDay;
  readonly dayOffset: number;
  readonly isOverdue: boolean;
  readonly isYesterday: boolean;
}

export type TaskListDateBucket = 'overdue' | 'today' | 'upcoming' | 'noDate';

export interface TaskListDateGroup {
  readonly bucket: TaskListDateBucket;
  readonly tasks: readonly TaskBoardTask[];
}

export interface ZonedDateTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const DATE_BUCKET_ORDER: readonly TaskListDateBucket[] = [
  'overdue',
  'today',
  'upcoming',
  'noDate',
];

export function getCalendarDayInZone(
  instant: Date,
  timeZone: string
): CalendarDay {
  const parts = getZonedParts(instant, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

export function compareCalendarDays(a: CalendarDay, b: CalendarDay): number {
  return compareCalendarDates(a, b);
}

export function calendarDayDiff(
  target: CalendarDay,
  reference: CalendarDay
): number {
  return sharedCalendarDayDiff(target, reference);
}

export function addCalendarDays(day: CalendarDay, delta: number): CalendarDay {
  return sharedAddCalendarDays(day, delta);
}

// Resolves a local wall-clock instant in an IANA zone into UTC across DST offsets,
// taking the first occurrence on fall-back and the next valid instant on spring-forward.
export function zonedWallTimeToUtc(
  parts: ZonedDateTimeParts,
  timeZone: string
): Date {
  return new Date(resolveWallTimeToUtcMs(parts, timeZone, 'next-valid'));
}

export function taskStartOfDayInZone(day: CalendarDay, timeZone: string): Date {
  return zonedWallTimeToUtc(
    {
      year: day.year,
      month: day.month,
      day: day.day,
      hour: 0,
      minute: 0,
      second: 0,
    },
    timeZone
  );
}

export function taskEndOfDayInZone(day: CalendarDay, timeZone: string): Date {
  return zonedWallTimeToUtc(
    {
      year: day.year,
      month: day.month,
      day: day.day,
      hour: 23,
      minute: 59,
      second: 59,
    },
    timeZone
  );
}

export function isTaskOverdue(
  endDate: Date | null,
  now: Date,
  timeZone: string
): boolean {
  if (endDate === null || Number.isNaN(endDate.getTime())) return false;
  return (
    compareCalendarDays(
      getCalendarDayInZone(endDate, timeZone),
      getCalendarDayInZone(now, timeZone)
    ) < 0
  );
}

export function getTimeUntilNextDayMs(now: Date, timeZone: string): number {
  const today = getCalendarDayInZone(now, timeZone);
  const tomorrow = addCalendarDays(today, 1);
  const nextMidnight = taskStartOfDayInZone(tomorrow, timeZone);
  return nextMidnight.getTime() - now.getTime();
}

export function getTaskDueDateLabel(
  endDate: Date | null,
  now: Date,
  timeZone: string,
  options?: {
    readonly open?: boolean;
    readonly suppressesDeadlines?: boolean;
  }
): TaskDueDateLabel | null {
  if (endDate === null || Number.isNaN(endDate.getTime())) return null;
  const day = getCalendarDayInZone(endDate, timeZone);
  const today = getCalendarDayInZone(now, timeZone);
  const dayOffset = calendarDayDiff(day, today);
  const open = options?.open ?? true;
  const suppressesDeadlines = options?.suppressesDeadlines ?? false;

  let kind: TaskDueDateKind;
  if (dayOffset < 0) {
    kind = 'overdue';
  } else if (dayOffset === 0) {
    kind = 'today';
  } else if (dayOffset === 1) {
    kind = 'tomorrow';
  } else {
    kind = 'later';
  }

  return {
    kind,
    day,
    dayOffset,
    isOverdue: open && !suppressesDeadlines && dayOffset < 0,
    isYesterday: dayOffset === -1,
  };
}

export function isTaskOpenInList(
  task: TaskBoardTask,
  list: TaskBoardList | null | undefined
): boolean {
  if (task.closedAt !== null || task.completed === true) return false;
  if (listCompletesWork(list)) return false;
  return true;
}

export function buildTaskListDateGroups(
  tasks: readonly TaskBoardTask[],
  lists: readonly TaskBoardList[],
  now: Date,
  timeZone: string
): TaskListDateGroup[] {
  if (tasks.length === 0) return [];

  const listsById = new Map<string, TaskBoardList>();
  for (const list of lists) {
    listsById.set(list.id, list);
  }

  const buckets = new Map<TaskListDateBucket, TaskBoardTask[]>([
    ['overdue', []],
    ['today', []],
    ['upcoming', []],
    ['noDate', []],
  ]);

  const today = getCalendarDayInZone(now, timeZone);

  for (const task of tasks) {
    const list = listsById.get(task.listId);
    const start = task.startDate;
    const end = task.endDate;

    if (start === null && end === null) {
      buckets.get('noDate')?.push(task);
      continue;
    }

    const open = isTaskOpenInList(task, list);
    const suppresses = listSuppressesDeadlines(list);
    const dueDay =
      end !== null && !Number.isNaN(end.getTime())
        ? getCalendarDayInZone(end, timeZone)
        : null;

    if (
      open &&
      !suppresses &&
      end !== null &&
      isTaskOverdue(end, now, timeZone)
    ) {
      buckets.get('overdue')?.push(task);
      continue;
    }

    if (open && dueDay !== null && compareCalendarDays(dueDay, today) === 0) {
      buckets.get('today')?.push(task);
      continue;
    }

    if (
      (dueDay !== null && compareCalendarDays(dueDay, today) !== 0) ||
      start !== null
    ) {
      buckets.get('upcoming')?.push(task);
      continue;
    }

    buckets.get('noDate')?.push(task);
  }

  const result: TaskListDateGroup[] = [];
  for (const bucket of DATE_BUCKET_ORDER) {
    const items = buckets.get(bucket);
    if (items !== undefined && items.length > 0) {
      result.push({ bucket, tasks: items });
    }
  }
  return result;
}
