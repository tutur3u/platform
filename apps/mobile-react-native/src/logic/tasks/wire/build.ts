// Mirrors apps/mobile/lib/data/repositories/task_repository.dart, task_repository_helpers.dart, task_repository_planning.dart, and data/models/task_bulk.dart

import {
  normalizeListColor,
  normalizeListStatus,
  taskEndOfDayInZone,
  taskStartOfDayInZone,
  type CalendarDay,
  type TaskPriority,
} from '../board-detail';
import { normalizeTaskLabelColor } from '../validate';

export type BoardStatusAction = 'archive' | 'unarchive' | 'delete' | 'restore';

export interface CreateBoardRequest {
  readonly name: string;
  readonly icon?: string | null;
}

export interface DuplicateBoardRequest {
  readonly targetWorkspaceId: string;
  readonly newBoardName?: string | null;
}

export interface CreateBoardListRequest {
  readonly name: string;
  readonly status?: string;
  readonly color?: string;
}

export interface UpdateBoardListRequest {
  readonly name?: string;
  readonly status?: string;
  readonly color?: string;
  readonly position?: number;
  readonly deleted?: boolean;
}

export interface CreateBoardTaskRequest {
  readonly listId: string;
  readonly name: string;
  readonly description?: string | null;
  readonly priority?: TaskPriority | null;
  readonly startDay?: CalendarDay | null;
  readonly endDay?: CalendarDay | null;
  readonly timeZone: string;
  readonly estimationPoints?: number | null;
  readonly labelIds?: readonly string[];
  readonly projectIds?: readonly string[];
  readonly assigneeIds?: readonly string[];
}

export interface UpdateBoardTaskRequest {
  readonly name?: string;
  readonly description?: string;
  readonly priority?: TaskPriority;
  readonly startDay?: CalendarDay;
  readonly endDay?: CalendarDay;
  readonly timeZone?: string;
  readonly estimationPoints?: number;
  readonly labelIds?: readonly string[];
  readonly projectIds?: readonly string[];
  readonly assigneeIds?: readonly string[];
  readonly completed?: boolean;
  readonly clearDescription?: boolean;
  readonly clearPriority?: boolean;
  readonly clearStartDate?: boolean;
  readonly clearEndDate?: boolean;
  readonly clearEstimationPoints?: boolean;
}

export interface PersonalPlacementRequest {
  readonly boardId: string;
  readonly listId: string;
  readonly sortKey?: number | null;
  readonly previousTaskId?: string | null;
  readonly nextTaskId?: string | null;
  readonly terminalStatus?: string | null;
}

export interface UpdateTaskDescriptionRequest {
  readonly description: string | null;
  readonly descriptionYjsState?: readonly number[];
}

export type TaskBulkOperation =
  | {
      readonly type: 'update_fields';
      readonly updates: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: 'move_to_list';
      readonly listId: string;
      readonly targetBoardId?: string;
    }
  | { readonly type: 'add_label'; readonly labelId: string }
  | { readonly type: 'remove_label'; readonly labelId: string }
  | { readonly type: 'add_project'; readonly projectId: string }
  | { readonly type: 'remove_project'; readonly projectId: string }
  | { readonly type: 'add_assignee'; readonly assigneeId: string }
  | { readonly type: 'remove_assignee'; readonly assigneeId: string }
  | { readonly type: 'clear_labels' }
  | { readonly type: 'clear_projects' }
  | { readonly type: 'clear_assignees' };

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function endOfDayWithMillisIso(day: CalendarDay, timeZone: string): string {
  const endSec = taskEndOfDayInZone(day, timeZone);
  return new Date(endSec.getTime() + 999).toISOString();
}

export function buildCreateBoardBody(
  input: CreateBoardRequest
): Record<string, unknown> {
  return {
    name: input.name,
    icon: input.icon ?? null,
  };
}

export function buildUpdateBoardBody(
  input: CreateBoardRequest
): Record<string, unknown> {
  return {
    name: input.name,
    icon: input.icon ?? null,
  };
}

export function buildDuplicateBoardBody(
  input: DuplicateBoardRequest
): Record<string, unknown> {
  const trimmed = input.newBoardName?.trim();
  const body: Record<string, unknown> = {
    targetWorkspaceId: input.targetWorkspaceId,
  };
  if (trimmed !== undefined && trimmed.length > 0) {
    body['newBoardName'] = trimmed;
  }
  return body;
}

export function buildBoardStatusActionBody(
  action: BoardStatusAction
): Record<string, boolean> {
  switch (action) {
    case 'archive':
      return { archived: true };
    case 'unarchive':
      return { archived: false };
    case 'delete':
      return { deleted: true };
    case 'restore':
      return { restore: true };
    default:
      return assertNever(action);
  }
}

export function buildCreateBoardListBody(
  input: CreateBoardListRequest
): Record<string, unknown> {
  return {
    name: input.name,
    status: normalizeListStatus(input.status) ?? 'active',
    color: normalizeListColor(input.color) ?? 'BLUE',
  };
}

export function buildUpdateBoardListBody(
  input: UpdateBoardListRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body['name'] = input.name;
  if (input.status !== undefined) {
    body['status'] = normalizeListStatus(input.status) ?? 'active';
  }
  if (input.color !== undefined) {
    body['color'] = normalizeListColor(input.color) ?? 'BLUE';
  }
  if (input.position !== undefined) body['position'] = input.position;
  if (input.deleted !== undefined) body['deleted'] = input.deleted;

  if (Object.keys(body).length === 0) {
    throw new Error('No task list fields provided for update');
  }
  return body;
}

export function buildCreateBoardTaskBody(
  input: CreateBoardTaskRequest
): Record<string, unknown> {
  // POST /tasks expects camelCase listId, matching TaskRepository.createBoardTask.
  const body: Record<string, unknown> = {
    name: input.name,
    listId: input.listId,
    description: input.description ?? null,
    priority: input.priority ?? null,
    start_date:
      input.startDay !== null && input.startDay !== undefined
        ? taskStartOfDayInZone(input.startDay, input.timeZone).toISOString()
        : null,
    end_date:
      input.endDay !== null && input.endDay !== undefined
        ? endOfDayWithMillisIso(input.endDay, input.timeZone)
        : null,
    estimation_points: input.estimationPoints ?? null,
  };
  if (input.labelIds !== undefined) body['label_ids'] = [...input.labelIds];
  if (input.projectIds !== undefined) {
    body['project_ids'] = [...input.projectIds];
  }
  if (input.assigneeIds !== undefined) {
    body['assignee_ids'] = [...input.assigneeIds];
  }
  return body;
}

export function buildUpdateBoardTaskBody(
  input: UpdateBoardTaskRequest
): Record<string, unknown> {
  if (input.description !== undefined && input.clearDescription === true) {
    throw new Error('description and clearDescription cannot both be provided');
  }
  if (input.priority !== undefined && input.clearPriority === true) {
    throw new Error('priority and clearPriority cannot both be provided');
  }
  if (input.startDay !== undefined && input.clearStartDate === true) {
    throw new Error('startDate and clearStartDate cannot both be provided');
  }
  if (input.endDay !== undefined && input.clearEndDate === true) {
    throw new Error('endDate and clearEndDate cannot both be provided');
  }
  if (
    input.estimationPoints !== undefined &&
    input.clearEstimationPoints === true
  ) {
    throw new Error(
      'estimationPoints and clearEstimationPoints cannot both be provided'
    );
  }

  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body['name'] = input.name;
  if (input.description !== undefined) body['description'] = input.description;
  if (input.clearDescription === true) body['description'] = null;
  if (input.priority !== undefined) body['priority'] = input.priority;
  if (input.clearPriority === true) body['priority'] = null;
  if (input.startDay !== undefined || input.endDay !== undefined) {
    const zone = input.timeZone?.trim();
    if (zone === undefined || zone.length === 0) {
      throw new Error('timeZone is required when updating startDay or endDay');
    }
    if (input.startDay !== undefined) {
      body['start_date'] = taskStartOfDayInZone(
        input.startDay,
        zone
      ).toISOString();
    }
    if (input.endDay !== undefined) {
      body['end_date'] = endOfDayWithMillisIso(input.endDay, zone);
    }
  }
  if (input.clearStartDate === true) body['start_date'] = null;
  if (input.clearEndDate === true) body['end_date'] = null;
  if (input.estimationPoints !== undefined) {
    body['estimation_points'] = input.estimationPoints;
  }
  if (input.clearEstimationPoints === true) body['estimation_points'] = null;
  if (input.labelIds !== undefined) body['label_ids'] = [...input.labelIds];
  if (input.projectIds !== undefined) {
    body['project_ids'] = [...input.projectIds];
  }
  if (input.assigneeIds !== undefined) {
    body['assignee_ids'] = [...input.assigneeIds];
  }
  if (input.completed !== undefined) body['completed'] = input.completed;

  if (Object.keys(body).length === 0) {
    throw new Error('No task fields provided for update');
  }
  return body;
}

export function buildMoveBoardTaskBody(listId: string): Record<string, string> {
  return { list_id: listId };
}

export function buildPersonalPlacementBody(
  input: PersonalPlacementRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    personal_board_id: input.boardId,
    personal_list_id: input.listId,
    personal_sort_key: input.sortKey ?? null,
  };
  if (input.previousTaskId !== null && input.previousTaskId !== undefined) {
    body['previous_task_id'] = input.previousTaskId;
  }
  if (input.nextTaskId !== null && input.nextTaskId !== undefined) {
    body['next_task_id'] = input.nextTaskId;
  }
  if (input.terminalStatus !== null && input.terminalStatus !== undefined) {
    body['terminal_status'] = input.terminalStatus;
  }
  return body;
}

export function buildUpdateTaskDescriptionBody(
  input: UpdateTaskDescriptionRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = { description: input.description };
  if (input.descriptionYjsState !== undefined) {
    body['description_yjs_state'] = [...input.descriptionYjsState];
  }
  return body;
}

function serializeBulkOperation(
  operation: TaskBulkOperation
): Record<string, unknown> {
  switch (operation.type) {
    case 'update_fields':
      return { type: 'update_fields', updates: { ...operation.updates } };
    case 'move_to_list':
      return operation.targetBoardId !== undefined
        ? {
            type: 'move_to_list',
            listId: operation.listId,
            targetBoardId: operation.targetBoardId,
          }
        : { type: 'move_to_list', listId: operation.listId };
    case 'add_label':
      return { type: 'add_label', labelId: operation.labelId };
    case 'remove_label':
      return { type: 'remove_label', labelId: operation.labelId };
    case 'add_project':
      return { type: 'add_project', projectId: operation.projectId };
    case 'remove_project':
      return { type: 'remove_project', projectId: operation.projectId };
    case 'add_assignee':
      return { type: 'add_assignee', assigneeId: operation.assigneeId };
    case 'remove_assignee':
      return { type: 'remove_assignee', assigneeId: operation.assigneeId };
    case 'clear_labels':
      return { type: 'clear_labels' };
    case 'clear_projects':
      return { type: 'clear_projects' };
    case 'clear_assignees':
      return { type: 'clear_assignees' };
    default:
      return assertNever(operation);
  }
}

export function buildBulkTasksBody(
  taskIds: readonly string[],
  operation: TaskBulkOperation
): Record<string, unknown> {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const id of taskIds) {
    const trimmed = id.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  if (normalized.length === 0) {
    throw new Error('No task IDs provided for bulk operation');
  }
  return {
    taskIds: normalized,
    operation: serializeBulkOperation(operation),
  };
}

export function buildTaskLabelBody(input: {
  readonly name: string;
  readonly color: string;
}): Record<string, string> {
  const normalizedColor = normalizeTaskLabelColor(input.color);
  if (normalizedColor === null) {
    throw new Error('Invalid task label color');
  }
  return {
    name: input.name,
    color: normalizedColor,
  };
}
