// Mirrors apps/mobile/lib/features/tasks_boards/view/task_board_form_dialog.dart, task_board_detail_page_list_form.dart, task_board_detail_page_board_layout.dart, task_board_detail_page_sheet_logic.dart, tasks_estimates/widgets/task_label_dialog.dart, and tasks_estimates/utils/task_label_colors.dart

import { normalizeHexColor } from '../../shared/json';
import {
  canCreateListInStatus,
  normalizeListColor,
  normalizeListStatus,
  resolveTaskPriority,
  taskEndOfDayInZone,
  taskStartOfDayInZone,
  type CalendarDay,
  type TaskBoardList,
  type TaskListColor,
  type TaskListStatus,
  type TaskPriority,
} from '../board-detail';

export const DEFAULT_TASK_LABEL_COLOR = '#3B82F6';

export type TaskValidationKey =
  | 'taskBoardsNameRequired'
  | 'taskBoardDetailNameRequired'
  | 'taskBoardDetailCannotCreateMoreClosedLists'
  | 'taskBoardDetailCannotMoveToClosedStatus'
  | 'taskBoardDetailTaskTitleRequired'
  | 'taskBoardDetailInvalidDateRange'
  | 'taskLabelsNameRequired'
  | 'taskLabelsColorInvalid';

export type ValidationResult<T, E extends Record<string, TaskValidationKey>> =
  | { readonly valid: true; readonly value: T }
  | { readonly valid: false; readonly errors: Readonly<Partial<E>> };

export interface BoardFormInput {
  readonly name: string;
  readonly icon?: string | null;
  readonly supportedIconKeys?: ReadonlySet<string>;
}

export interface BoardFormValue {
  readonly name: string;
  readonly icon: string | null;
}

export type BoardFormErrors = {
  readonly name: 'taskBoardsNameRequired';
};

export interface BoardRenameInput {
  readonly name: string;
}

export type BoardRenameErrors = {
  readonly name: 'taskBoardDetailNameRequired';
};

export interface ListFormInput {
  readonly name: string;
  readonly status?: string | null;
  readonly color?: string | null;
  readonly defaultColor?: TaskListColor;
  readonly existingLists?: readonly TaskBoardList[];
  readonly currentListId?: string | null;
}

export interface ListFormValue {
  readonly name: string;
  readonly status: TaskListStatus;
  readonly color: TaskListColor;
}

export type ListFormErrors = {
  readonly name: 'taskBoardDetailNameRequired';
  readonly status: 'taskBoardDetailCannotCreateMoreClosedLists';
};

export type ListMoveValidation =
  | { readonly valid: true; readonly targetStatus: TaskListStatus }
  | {
      readonly valid: false;
      readonly errorKey: 'taskBoardDetailCannotMoveToClosedStatus';
    };

export interface TaskFormInput {
  readonly name: string;
  readonly priority?: string | null;
  readonly startDate?: Date | null;
  readonly endDate?: Date | null;
  readonly estimationPoints?: number | null;
  readonly assigneeIds?: readonly string[];
  readonly workspaceMemberIds?: ReadonlySet<string>;
  readonly labelIds?: readonly string[];
  readonly projectIds?: readonly string[];
}

export interface TaskFormValue {
  readonly name: string;
  readonly priority: TaskPriority;
  readonly startDate: Date | null;
  readonly endDate: Date | null;
  readonly estimationPoints: number | null;
  readonly assigneeIds: readonly string[];
  readonly labelIds: readonly string[];
  readonly projectIds: readonly string[];
}

export type TaskFormErrors = {
  readonly name: 'taskBoardDetailTaskTitleRequired';
  readonly dateRange: 'taskBoardDetailInvalidDateRange';
};

export interface TaskDateRange {
  readonly startDate: Date | null;
  readonly endDate: Date | null;
}

export interface LabelFormInput {
  readonly name: string;
  readonly color: string;
}

export interface LabelFormValue {
  readonly name: string;
  readonly color: string;
}

export type LabelFormErrors = {
  readonly name: 'taskLabelsNameRequired';
  readonly color: 'taskLabelsColorInvalid';
};

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function dedupeIds(ids: readonly string[] | undefined): string[] {
  if (ids === undefined || ids.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function validDateOrNull(value: Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  return Number.isNaN(value.getTime()) ? null : value;
}

export function validateBoardForm(
  input: BoardFormInput
): ValidationResult<BoardFormValue, BoardFormErrors> {
  const name = input.name.trim();
  if (name.length === 0) {
    return { valid: false, errors: { name: 'taskBoardsNameRequired' } };
  }

  const rawIcon = input.icon ?? null;
  let icon: string | null = null;
  if (rawIcon !== null && rawIcon.length > 0) {
    icon =
      input.supportedIconKeys === undefined ||
      input.supportedIconKeys.has(rawIcon)
        ? rawIcon
        : null;
  }

  return { valid: true, value: { name, icon } };
}

export function validateBoardRenameForm(
  input: BoardRenameInput
): ValidationResult<{ readonly name: string }, BoardRenameErrors> {
  const name = input.name.trim();
  if (name.length === 0) {
    return { valid: false, errors: { name: 'taskBoardDetailNameRequired' } };
  }
  return { valid: true, value: { name } };
}

export function validateListForm(
  input: ListFormInput
): ValidationResult<ListFormValue, ListFormErrors> {
  const name = input.name.trim();
  const status = normalizeListStatus(input.status) ?? 'active';
  const color = normalizeListColor(input.color) ?? input.defaultColor ?? 'BLUE';
  const errors: {
    name?: 'taskBoardDetailNameRequired';
    status?: 'taskBoardDetailCannotCreateMoreClosedLists';
  } = {};

  if (name.length === 0) {
    errors.name = 'taskBoardDetailNameRequired';
  }
  if (
    status === 'closed' &&
    !canCreateListInStatus(
      input.existingLists ?? [],
      'closed',
      input.currentListId
    )
  ) {
    errors.status = 'taskBoardDetailCannotCreateMoreClosedLists';
  }

  if (errors.name !== undefined || errors.status !== undefined) {
    return { valid: false, errors };
  }

  return { valid: true, value: { name, status, color } };
}

export function validateListStatusMove(
  currentStatus: string | null | undefined,
  targetStatus: string | null | undefined
): ListMoveValidation {
  const normalizedCurrent = normalizeListStatus(currentStatus) ?? 'active';
  const normalizedTarget = normalizeListStatus(targetStatus) ?? 'active';
  if (normalizedCurrent === 'closed' || normalizedTarget === 'closed') {
    return {
      valid: false,
      errorKey: 'taskBoardDetailCannotMoveToClosedStatus',
    };
  }
  return { valid: true, targetStatus: normalizedTarget };
}

export function validateTaskForm(
  input: TaskFormInput
): ValidationResult<TaskFormValue, TaskFormErrors> {
  const name = input.name.trim();
  const startDate = validDateOrNull(input.startDate);
  const endDate = validDateOrNull(input.endDate);
  const errors: {
    name?: 'taskBoardDetailTaskTitleRequired';
    dateRange?: 'taskBoardDetailInvalidDateRange';
  } = {};

  if (name.length === 0) {
    errors.name = 'taskBoardDetailTaskTitleRequired';
  }
  if (
    startDate !== null &&
    endDate !== null &&
    endDate.getTime() < startDate.getTime()
  ) {
    errors.dateRange = 'taskBoardDetailInvalidDateRange';
  }

  if (errors.name !== undefined || errors.dateRange !== undefined) {
    return { valid: false, errors };
  }

  const rawAssignees = dedupeIds(input.assigneeIds);
  const sanitizedAssignees =
    input.workspaceMemberIds === undefined
      ? rawAssignees
      : rawAssignees.filter((id) => input.workspaceMemberIds?.has(id) === true);
  sanitizedAssignees.sort(compareCodeUnits);

  return {
    valid: true,
    value: {
      name,
      priority: resolveTaskPriority(input.priority),
      startDate,
      endDate,
      estimationPoints: input.estimationPoints ?? null,
      assigneeIds: sanitizedAssignees,
      labelIds: dedupeIds(input.labelIds),
      projectIds: dedupeIds(input.projectIds),
    },
  };
}

export function clampTaskDateRange(
  current: TaskDateRange,
  picked: CalendarDay,
  which: 'start' | 'end',
  timeZone: string
): TaskDateRange {
  if (which === 'start') {
    const startDate = taskStartOfDayInZone(picked, timeZone);
    const endDate =
      current.endDate !== null &&
      startDate.getTime() > current.endDate.getTime()
        ? taskEndOfDayInZone(picked, timeZone)
        : current.endDate;
    return { startDate, endDate };
  }

  const endDate = taskEndOfDayInZone(picked, timeZone);
  const startDate =
    current.startDate !== null &&
    endDate.getTime() < current.startDate.getTime()
      ? taskStartOfDayInZone(picked, timeZone)
      : current.startDate;
  return { startDate, endDate };
}

export function normalizeTaskLabelColor(
  raw: string | null | undefined
): string | null {
  if (raw === null || raw === undefined) return null;
  return normalizeHexColor(raw);
}

export function taskLabelColorOrDefault(
  raw: string | null | undefined
): string {
  return normalizeTaskLabelColor(raw) ?? DEFAULT_TASK_LABEL_COLOR;
}

export function validateLabelForm(
  input: LabelFormInput
): ValidationResult<LabelFormValue, LabelFormErrors> {
  const name = input.name.trim();
  const color = normalizeTaskLabelColor(input.color);
  const errors: {
    name?: 'taskLabelsNameRequired';
    color?: 'taskLabelsColorInvalid';
  } = {};

  if (name.length === 0) {
    errors.name = 'taskLabelsNameRequired';
  }
  if (color === null) {
    errors.color = 'taskLabelsColorInvalid';
  }

  if (
    errors.name !== undefined ||
    errors.color !== undefined ||
    color === null
  ) {
    return { valid: false, errors };
  }

  return { valid: true, value: { name, color } };
}
