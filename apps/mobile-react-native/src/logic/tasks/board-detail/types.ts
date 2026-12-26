// Mirrors apps/mobile/lib/data/models/task_board_list.dart, task_board_task.dart, features/tasks_boards/cubit/task_board_detail_state.dart, and view/task_board_detail_page_view_settings.dart

import type { CalendarDate } from '../../shared/zonedTime';

export type CalendarDay = CalendarDate;

export const SUPPORTED_LIST_STATUSES = [
  'documents',
  'not_started',
  'active',
  'review',
  'done',
  'closed',
] as const;

export type TaskListStatus = (typeof SUPPORTED_LIST_STATUSES)[number];

export const SUPPORTED_LIST_COLORS = [
  'GRAY',
  'RED',
  'BLUE',
  'GREEN',
  'YELLOW',
  'ORANGE',
  'PURPLE',
  'PINK',
  'INDIGO',
  'CYAN',
] as const;

export type TaskListColor = (typeof SUPPORTED_LIST_COLORS)[number];

export const SUPPORTED_TASK_PRIORITIES = [
  'critical',
  'high',
  'normal',
  'low',
] as const;

export type TaskPriority = (typeof SUPPORTED_TASK_PRIORITIES)[number];

/** Server wire representation for optional task priority. */
export type NullableTaskPriority = TaskPriority | null;

export interface TaskBoardList {
  readonly id: string;
  readonly boardId: string;
  readonly name: string | null;
  readonly status: string | null;
  readonly color: string | null;
  readonly position: number | null;
  readonly archived: boolean;
  readonly taskCount: number | null;
}

export interface TaskBoardTaskAssignee {
  readonly id: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly avatarUrl: string | null;
}

export interface TaskBoardTaskLabel {
  readonly id: string;
  readonly name: string | null;
  readonly color: string | null;
}

export interface TaskBoardTaskProject {
  readonly id: string;
  readonly name: string | null;
}

export interface TaskBoardTask {
  readonly id: string;
  readonly listId: string;
  readonly displayNumber: number | null;
  readonly sortKey: number | null;
  readonly isPersonalExternal: boolean;
  readonly name: string | null;
  readonly description: string | null;
  readonly priority: string | null;
  readonly completed: boolean | null;
  readonly startDate: Date | null;
  readonly endDate: Date | null;
  readonly createdAt: Date | null;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
  readonly estimationPoints: number | null;
  readonly assigneeIds: readonly string[];
  readonly labelIds: readonly string[];
  readonly projectIds: readonly string[];
  readonly assignees: readonly TaskBoardTaskAssignee[];
  readonly labels: readonly TaskBoardTaskLabel[];
  readonly projects: readonly TaskBoardTaskProject[];
}

export interface TaskBoardDetailFilters {
  readonly listIds: ReadonlySet<string>;
  readonly statuses: ReadonlySet<string>;
  readonly priorities: ReadonlySet<string>;
  readonly assigneeIds: ReadonlySet<string>;
  readonly labelIds: ReadonlySet<string>;
  readonly projectIds: ReadonlySet<string>;
  readonly undatedOnly: boolean;
}

export const EMPTY_BOARD_DETAIL_FILTERS: TaskBoardDetailFilters = {
  listIds: new Set<string>(),
  statuses: new Set<string>(),
  priorities: new Set<string>(),
  assigneeIds: new Set<string>(),
  labelIds: new Set<string>(),
  projectIds: new Set<string>(),
  undatedOnly: false,
};

export type TaskBoardListSortField =
  | 'name'
  | 'priority'
  | 'start_date'
  | 'end_date'
  | 'created_at'
  | 'assignees';

export interface TaskBoardListSort {
  readonly field: TaskBoardListSortField;
  readonly ascending: boolean;
}

export interface TaskBoardViewSettings {
  readonly showCompleted: boolean;
  readonly hideEmptyLists: boolean;
  readonly compactCards: boolean;
  readonly sort: TaskBoardListSort;
}

export const DEFAULT_BOARD_VIEW_SETTINGS: TaskBoardViewSettings = {
  showCompleted: false,
  hideEmptyLists: true,
  compactCards: false,
  sort: { field: 'priority', ascending: false },
};

const LIST_STATUS_SET: ReadonlySet<string> = new Set(SUPPORTED_LIST_STATUSES);
const LIST_COLOR_SET: ReadonlySet<string> = new Set(SUPPORTED_LIST_COLORS);

export function normalizeListStatus(
  rawStatus: string | null | undefined
): TaskListStatus | null {
  if (rawStatus === null || rawStatus === undefined) return null;
  const normalized = rawStatus.trim().toLowerCase();
  if (normalized.length === 0 || !LIST_STATUS_SET.has(normalized)) {
    return null;
  }
  switch (normalized) {
    case 'documents':
    case 'not_started':
    case 'active':
    case 'review':
    case 'done':
    case 'closed':
      return normalized;
    default:
      return null;
  }
}

export function normalizeListColor(
  rawColor: string | null | undefined
): TaskListColor | null {
  if (rawColor === null || rawColor === undefined) return null;
  const normalized = rawColor.trim().toUpperCase();
  if (normalized.length === 0 || !LIST_COLOR_SET.has(normalized)) {
    return null;
  }
  switch (normalized) {
    case 'GRAY':
    case 'RED':
    case 'BLUE':
    case 'GREEN':
    case 'YELLOW':
    case 'ORANGE':
    case 'PURPLE':
    case 'PINK':
    case 'INDIGO':
    case 'CYAN':
      return normalized;
    default:
      return null;
  }
}

export function isListDone(list: TaskBoardList | null | undefined): boolean {
  return normalizeListStatus(list?.status) === 'done';
}

export function isListReview(list: TaskBoardList | null | undefined): boolean {
  return normalizeListStatus(list?.status) === 'review';
}

export function isListClosed(list: TaskBoardList | null | undefined): boolean {
  return normalizeListStatus(list?.status) === 'closed';
}

export function listCompletesWork(
  list: TaskBoardList | null | undefined
): boolean {
  return isListDone(list) || isListClosed(list);
}

export function listSuppressesDeadlines(
  list: TaskBoardList | null | undefined
): boolean {
  return isListReview(list) || isListDone(list) || isListClosed(list);
}
