import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import {
  compareCalendarDays,
  getCalendarDayInZone,
  taskEndOfDayInZone,
  taskStartOfDayInZone,
  type CalendarDay,
} from '../../logic/tasks/board-detail';
import type { SorbetHueName } from '../../ui';
import type { TaskPriority } from '../tasks/types';

export const TASK_TITLE_MAX_LENGTH = 1024;

export type BoardDeleteDialogMode = 'trash' | 'permanent';

export type QuickAddListStatus =
  | 'documents'
  | 'not_started'
  | 'active'
  | 'review'
  | 'done'
  | 'closed';

export interface RecycleBinTaskLabel {
  readonly id: string;
  readonly name: string;
  readonly tone?: SorbetHueName;
  readonly color?: string | null;
}

export interface RecycleBinTaskProject {
  readonly id: string;
  readonly name: string | null;
}

export interface RecycleBinTask {
  readonly id: string;
  readonly name: string | null;
  readonly listId?: string | null;
  readonly listName?: string | null;
  readonly priority: TaskPriority;
  readonly estimationPoints?: number | null;
  readonly labels?: readonly RecycleBinTaskLabel[];
  readonly projects?: readonly RecycleBinTaskProject[];
  readonly deletedAt?: string | null;
  readonly deletedAtLabel?: string | null;
}

export interface BatchActionFailure {
  readonly id: string;
  readonly label?: string;
  readonly message?: string;
}

export interface BatchActionResult {
  readonly succeededIds: readonly string[];
  readonly failed: readonly BatchActionFailure[];
}

export interface NormalizedBatchActionResult {
  readonly succeededIds: readonly string[];
  readonly failed: readonly BatchActionFailure[];
}

export interface QuickAddBoardOption {
  readonly id: string;
  readonly name: string | null;
  readonly wsId: string;
  readonly archived?: boolean;
  readonly recentlyDeleted?: boolean;
}

export interface QuickAddListOption {
  readonly id: string;
  readonly boardId: string;
  readonly name: string | null;
  readonly status: QuickAddListStatus;
  readonly archived?: boolean;
}

export interface QuickAddPickedDate {
  readonly iso: string;
  readonly day?: CalendarDay;
  readonly label?: string | null;
}

export interface QuickAddTaskEditable {
  readonly id: string;
  readonly wsId?: string | null;
  readonly boardId?: string | null;
  readonly listId?: string | null;
  readonly name: string | null;
  readonly priority: TaskPriority;
  readonly startDateIso?: string | null;
  readonly endDateIso?: string | null;
  readonly endDateLabel?: string | null;
  readonly completed?: boolean;
  readonly closedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly listArchived?: boolean;
}

export interface QuickAddCreatePayload {
  readonly boardId: string;
  readonly boardWsId: string;
  readonly name: string;
  readonly listId: string;
  readonly priority: TaskPriority;
  readonly end_date: string | null;
}

export interface QuickAddEditPayload {
  readonly taskId: string;
  readonly name?: string;
  readonly priority?: TaskPriority;
  readonly start_date?: string | null;
  readonly end_date?: string | null;
}

const CALENDAR_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function parseQuickAddDueDay(
  raw: string | null | undefined,
  timeZone: string
): CalendarDay | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const parsed = parseTimestamp(trimmed);
  if (parsed === null) return null;
  if (CALENDAR_DATE_ONLY.test(trimmed)) {
    return {
      year: parsed.getUTCFullYear(),
      month: parsed.getUTCMonth() + 1,
      day: parsed.getUTCDate(),
    };
  }
  return getCalendarDayInZone(parsed, timeZone);
}

export function areCalendarDaysEqual(
  a: CalendarDay | null,
  b: CalendarDay | null
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return compareCalendarDays(a, b) === 0;
}

export function formatCalendarDayIso(day: CalendarDay): string {
  const y = String(day.year).padStart(4, '0');
  const m = String(day.month).padStart(2, '0');
  const d = String(day.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function serializeDueEndOfDayIso(
  day: CalendarDay,
  timeZone: string
): string {
  const endSec = taskEndOfDayInZone(day, timeZone);
  return new Date(endSec.getTime() + 999).toISOString();
}

export function formatQuickAddDueDay(day: CalendarDay, locale: Locale): string {
  const utcMidday = new Date(Date.UTC(day.year, day.month - 1, day.day));
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(utcMidday);
    } catch {
      return formatCalendarDayIso(day);
    }
  }
  return formatCalendarDayIso(day);
}

export function isActiveBoardOption(
  board: QuickAddBoardOption,
  workspaceId?: string
): boolean {
  if (board.archived || board.recentlyDeleted) return false;
  if (workspaceId !== undefined && board.wsId !== workspaceId) return false;
  return true;
}

export function isQuickAddEligibleList(
  list: QuickAddListOption,
  boardId: string
): boolean {
  if (list.boardId !== boardId) return false;
  if (list.archived) return false;
  return list.status === 'active' || list.status === 'not_started';
}

export function canQuickEditTask(task: QuickAddTaskEditable): boolean {
  if (task.completed || task.closedAt != null || task.deletedAt != null) {
    return false;
  }
  if (task.listArchived) return false;
  const wsId = task.wsId?.trim() ?? '';
  const boardId = task.boardId?.trim() ?? '';
  const listId = task.listId?.trim() ?? '';
  return wsId.length > 0 && boardId.length > 0 && listId.length > 0;
}

/**
 * Clamps `start_date` to start-of-day in `timeZone` when a changed due day's
 * end-of-day precedes the task's current start timestamp.
 */
export function clampQuickEditStartDate(
  startDateIso: string | null | undefined,
  nextDueDay: CalendarDay | null,
  timeZone: string
): string | undefined {
  if (!startDateIso || nextDueDay === null) return undefined;
  const startDate = parseTimestamp(startDateIso);
  if (startDate === null) return undefined;
  const dueEndMs = taskEndOfDayInZone(nextDueDay, timeZone).getTime() + 999;
  if (dueEndMs < startDate.getTime()) {
    return taskStartOfDayInZone(nextDueDay, timeZone).toISOString();
  }
  return undefined;
}

export function buildQuickAddCreatePayload(input: {
  readonly board: QuickAddBoardOption;
  readonly listId: string;
  readonly name: string;
  readonly priority: TaskPriority;
  readonly dueDay: CalendarDay | null;
  readonly timeZone: string;
}): QuickAddCreatePayload {
  return {
    boardId: input.board.id,
    boardWsId: input.board.wsId,
    name: input.name,
    listId: input.listId,
    priority: input.priority,
    end_date:
      input.dueDay !== null
        ? serializeDueEndOfDayIso(input.dueDay, input.timeZone)
        : null,
  };
}

export function buildQuickAddEditPayload(input: {
  readonly task: QuickAddTaskEditable;
  readonly name: string;
  readonly priority: TaskPriority;
  readonly dueDay: CalendarDay | null;
  readonly changeName: boolean;
  readonly changePriority: boolean;
  readonly changeDue: boolean;
  readonly timeZone: string;
}): QuickAddEditPayload {
  const clampedStart =
    input.changeDue && input.dueDay !== null
      ? clampQuickEditStartDate(
          input.task.startDateIso,
          input.dueDay,
          input.timeZone
        )
      : undefined;
  return {
    taskId: input.task.id,
    ...(input.changeName ? { name: input.name } : {}),
    ...(input.changePriority ? { priority: input.priority } : {}),
    ...(clampedStart !== undefined ? { start_date: clampedStart } : {}),
    ...(input.changeDue
      ? {
          end_date:
            input.dueDay !== null
              ? serializeDueEndOfDayIso(input.dueDay, input.timeZone)
              : null,
        }
      : {}),
  };
}

export function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string'
  ) {
    const trimmed = (error as { message: string }).message.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return fallback;
}

export function normalizeBatchResult(
  requestedIds: readonly string[],
  raw: BatchActionResult | undefined,
  error: unknown,
  resolveLabel: (id: string) => string,
  fallbackErrorMessage: string
): NormalizedBatchActionResult {
  const requestedSet = new Set(requestedIds);

  if (error !== undefined || !raw) {
    const message = extractErrorMessage(error, fallbackErrorMessage);
    return {
      succeededIds: [],
      failed: requestedIds.map((id) => ({
        id,
        label: resolveLabel(id),
        message,
      })),
    };
  }

  const succeededSet = new Set<string>();
  for (const id of raw.succeededIds) {
    if (requestedSet.has(id)) {
      succeededSet.add(id);
    }
  }

  const failedById = new Map<string, BatchActionFailure>();
  for (const item of raw.failed) {
    if (!requestedSet.has(item.id) || succeededSet.has(item.id)) continue;
    failedById.set(item.id, {
      id: item.id,
      label: item.label?.trim() || resolveLabel(item.id),
      message: item.message,
    });
  }

  for (const id of requestedIds) {
    if (!succeededSet.has(id) && !failedById.has(id)) {
      failedById.set(id, {
        id,
        label: resolveLabel(id),
        message: fallbackErrorMessage,
      });
    }
  }

  return {
    succeededIds: Array.from(succeededSet),
    failed: requestedIds
      .filter((id) => failedById.has(id))
      .map((id) => failedById.get(id)!),
  };
}

export function formatFailedItemNames(
  failed: readonly BatchActionFailure[],
  resolveFallbackLabel: (id: string) => string
): string {
  return failed
    .map((entry) => entry.label?.trim() || resolveFallbackLabel(entry.id))
    .join(', ');
}

export function mapLabelColorToHue(
  raw: string | null | undefined
): SorbetHueName {
  switch (raw?.trim().toUpperCase()) {
    case 'RED':
      return 'red';
    case 'ORANGE':
      return 'orange';
    case 'YELLOW':
      return 'yellow';
    case 'GREEN':
      return 'green';
    case 'BLUE':
    case 'SKY':
    case 'INDIGO':
      return 'blue';
    case 'CYAN':
    case 'TEAL':
      return 'teal';
    case 'PURPLE':
      return 'purple';
    case 'PINK':
      return 'pink';
    default:
      return 'gray';
  }
}

export function formatRecycleBinDeletedTime(
  deletedAt: string | null | undefined,
  now: Date,
  locale: Locale
): string {
  const m = getMessages(locale);
  const parsed = parseTimestamp(deletedAt);
  if (parsed === null) {
    return formatMessage(
      m.taskBoardDetailDeletedAgo,
      { time: m.notificationsJustNow },
      locale
    );
  }

  const diffMs = Math.max(0, now.getTime() - parsed.getTime());
  const days = Math.floor(diffMs / 86_400_000);
  const hours = Math.floor(diffMs / 3_600_000);
  const minutes = Math.floor(diffMs / 60_000);

  let relative: string;
  if (days > 0) {
    relative = formatMessage(m.taskBoardDetailDaysAgo, { count: days }, locale);
  } else if (hours > 0) {
    relative = formatMessage(m.notificationsHoursAgo, { count: hours }, locale);
  } else if (minutes > 0) {
    relative = formatMessage(
      m.notificationsMinutesAgo,
      { count: minutes },
      locale
    );
  } else {
    relative = m.notificationsJustNow;
  }

  return formatMessage(m.taskBoardDetailDeletedAgo, { time: relative }, locale);
}
