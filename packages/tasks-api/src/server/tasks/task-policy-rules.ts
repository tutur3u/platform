import { z } from 'zod';

/**
 * Framework-independent task mutation rules shared by task creation, the task
 * update (PUT), move and bulk routes. Route adapters map each rule outcome to
 * an HTTP response.
 */

const isoCalendarDate = z.iso.date();
const isoDateTime = z.iso.datetime({ local: true, offset: true });

/**
 * Accepts the date formats task clients send: a calendar date (`2026-12-01`,
 * from date inputs and the CLI), or an ISO 8601 date-time in UTC (`Z`, from
 * `toISOString()` and Dart `toUtc().toIso8601String()`), with a `±HH:MM`
 * offset (stored values echoed back), or without an offset. Zod's ISO date
 * patterns check month lengths and leap years, so a date that does not exist,
 * such as `2026-02-30`, is refused in both forms even though `Date.parse`
 * rolls it over to March. Year `0000` is refused too: PostgreSQL has no year
 * zero in its AD/BC calendar and rejects it as out of range.
 */
export function isTaskDateInput(value: string) {
  if (value.startsWith('0000-')) return false;
  return (
    isoCalendarDate.safeParse(value).success ||
    isoDateTime.safeParse(value).success
  );
}

export const taskDateInputSchema = z
  .string()
  .refine(isTaskDateInput, { message: 'Invalid date' });

export type TaskListArchiveState = {
  archived?: boolean | null;
  deleted?: boolean | null;
};

/** A list archived through either flag accepts no incoming tasks. */
export function isArchivedTaskList(list: TaskListArchiveState) {
  return list.archived === true || list.deleted === true;
}

export type TaskMoveTargetViolation = 'archived_list' | 'guest_cross_board';

/**
 * Checks a move of one task into `targetList`. Guests (board-share access)
 * may only move tasks within the shared board they were granted.
 */
export function findTaskMoveTargetViolation({
  accessMode,
  sourceBoardId,
  targetList,
}: {
  accessMode: 'member' | 'guest';
  sourceBoardId: string | null | undefined;
  targetList: TaskListArchiveState & { board_id: string };
}): TaskMoveTargetViolation | null {
  if (isArchivedTaskList(targetList)) return 'archived_list';
  if (accessMode === 'guest' && targetList.board_id !== sourceBoardId) {
    return 'guest_cross_board';
  }
  return null;
}
