// Mirrors apps/mobile/lib/data/models/task_board_detail.dart, task_label.dart, workspace_user_option.dart, task_project_summary.dart, task_bulk.dart, and user_task.dart

import {
  isJsonObject,
  readBool,
  readDate,
  readInt,
  readNonEmptyTrimmedString,
  readString,
  readTrimmedString,
  requireJsonObject,
  requireNonEmptyRawString,
  requireNonEmptyTrimmedString,
  requireStringField,
} from './json';
import {
  parseTaskBoardList,
  parseTaskBoardTask,
  parseTaskBoardTaskAssigneeList,
  parseTaskBoardTaskLabelList,
} from './parse';
import type {
  TaskBoardDetail,
  TaskBoardInfo,
  TaskBulkFailure,
  TaskBulkResult,
  TaskBulkTaskMeta,
  TaskLabel,
  TaskListInfo,
  TaskProjectLinkedTask,
  TaskProjectSummary,
  TaskProjectUserSummary,
  TaskWorkspaceInfo,
  UserTask,
  WorkspaceUserOption,
} from './types';

export function parseTaskLabel(raw: unknown): TaskLabel {
  const obj = requireJsonObject(raw, 'TaskLabel.fromJson');
  return {
    id: requireNonEmptyRawString(obj, 'id', 'TaskLabel.fromJson'),
    wsId: requireNonEmptyRawString(obj, 'ws_id', 'TaskLabel.fromJson'),
    name: requireNonEmptyRawString(obj, 'name', 'TaskLabel.fromJson'),
    color: requireNonEmptyRawString(obj, 'color', 'TaskLabel.fromJson'),
    createdAt: readDate(obj['created_at']),
    updatedAt: readDate(obj['updated_at']),
  };
}

export function parseWorkspaceUserOption(raw: unknown): WorkspaceUserOption {
  const obj = requireJsonObject(raw, 'WorkspaceUserOption.fromJson');
  return {
    id: requireStringField(obj, 'id', 'WorkspaceUserOption.fromJson'),
    displayName:
      readString(obj['display_name']) ?? readString(obj['full_name']) ?? '',
    fullName: readString(obj['full_name']),
    email: readString(obj['email']),
    avatarUrl: readString(obj['avatar_url']),
  };
}

export function parseTaskProjectSummary(raw: unknown): TaskProjectSummary {
  const obj = requireJsonObject(raw, 'TaskProjectSummary.fromJson');
  const leadRaw = obj['lead'];
  const lead: TaskProjectUserSummary | null = isJsonObject(leadRaw)
    ? {
        id: requireStringField(
          leadRaw,
          'id',
          'TaskProjectUserSummary.fromJson'
        ),
        displayName: readString(leadRaw['display_name']) ?? '',
        avatarUrl: readString(leadRaw['avatar_url']),
      }
    : null;

  const linkedTasks: TaskProjectLinkedTask[] = [];
  if (Array.isArray(obj['linkedTasks'])) {
    for (const item of obj['linkedTasks']) {
      if (!isJsonObject(item)) continue;
      linkedTasks.push({
        id: requireStringField(item, 'id', 'TaskProjectLinkedTask.fromJson'),
        name: readString(item['name']) ?? '',
        completedAt: readDate(item['completed_at']),
        priority: readString(item['priority']),
        listName: readString(item['listName']),
      });
    }
  }

  return {
    id: requireStringField(obj, 'id', 'TaskProjectSummary.fromJson'),
    name: readString(obj['name']) ?? '',
    description: readString(obj['description']),
    wsId: readString(obj['ws_id']) ?? '',
    creatorId: readString(obj['creator_id']) ?? '',
    leadId: readString(obj['lead_id']),
    lead,
    status: readString(obj['status']),
    priority: readString(obj['priority']),
    healthStatus: readString(obj['health_status']),
    startDate: readDate(obj['start_date']),
    endDate: readDate(obj['end_date']),
    archived: readBool(obj['archived']),
    createdAt: readDate(obj['created_at']) ?? new Date(0),
    updatedAt: readDate(obj['updated_at']),
    tasksCount: readInt(obj['tasksCount']) ?? 0,
    completedTasksCount: readInt(obj['completedTasksCount']) ?? 0,
    linkedTasks,
  };
}

export function parseTaskBoardDetail(raw: unknown): TaskBoardDetail {
  const obj = requireJsonObject(raw, 'TaskBoardDetail.fromJson');
  const lists = Array.isArray(obj['lists'])
    ? obj['lists'].filter(isJsonObject).map(parseTaskBoardList)
    : [];
  const tasks = Array.isArray(obj['tasks'])
    ? obj['tasks'].filter(isJsonObject).map(parseTaskBoardTask)
    : [];
  const labels = Array.isArray(obj['labels'])
    ? obj['labels'].filter(isJsonObject).map(parseTaskLabel)
    : [];
  const members = Array.isArray(obj['members'])
    ? obj['members'].filter(isJsonObject).map(parseWorkspaceUserOption)
    : [];
  const projects = Array.isArray(obj['projects'])
    ? obj['projects'].filter(isJsonObject).map(parseTaskProjectSummary)
    : [];

  return {
    id: requireNonEmptyTrimmedString(obj, 'id', 'TaskBoardDetail.fromJson'),
    wsId: requireNonEmptyTrimmedString(
      obj,
      'ws_id',
      'TaskBoardDetail.fromJson'
    ),
    name: readTrimmedString(obj['name']),
    icon: readTrimmedString(obj['icon']),
    ticketPrefix: readTrimmedString(obj['ticket_prefix']),
    createdAt: readDate(obj['created_at']),
    archivedAt: readDate(obj['archived_at']),
    deletedAt: readDate(obj['deleted_at']),
    estimationType: readTrimmedString(obj['estimation_type']),
    extendedEstimation: readBool(obj['extended_estimation']) ?? false,
    allowZeroEstimates: readBool(obj['allow_zero_estimates']) ?? true,
    countUnestimatedIssues: readBool(obj['count_unestimated_issues']) ?? false,
    lists,
    tasks,
    labels,
    members,
    projects,
  };
}

export function parseTaskBulkResult(raw: unknown): TaskBulkResult {
  const obj = requireJsonObject(raw, 'TaskBulkResult.fromJson');
  const taskIds = Array.isArray(obj['taskIds'])
    ? obj['taskIds'].filter((item): item is string => typeof item === 'string')
    : [];
  const succeededTaskIds = Array.isArray(obj['succeededTaskIds'])
    ? obj['succeededTaskIds'].filter(
        (item): item is string => typeof item === 'string'
      )
    : [];

  const failures: TaskBulkFailure[] = [];
  if (Array.isArray(obj['failures'])) {
    for (const item of obj['failures']) {
      if (!isJsonObject(item)) continue;
      failures.push({
        taskId: readNonEmptyTrimmedString(item['taskId']) ?? 'unknown',
        error: readString(item['error']) ?? 'Unknown error',
      });
    }
  }

  // Without a prototype, a key such as `__proto__` is stored like any other.
  const taskMetaById = Object.create(null) as Record<string, TaskBulkTaskMeta>;
  if (isJsonObject(obj['taskMetaById'])) {
    for (const [key, value] of Object.entries(obj['taskMetaById'])) {
      if (!isJsonObject(value)) continue;
      taskMetaById[key] = {
        listId: readString(value['list_id']),
        completedAt: readDate(value['completed_at']),
        closedAt: readDate(value['closed_at']),
      };
    }
  }

  return {
    successCount: readInt(obj['successCount']) ?? 0,
    failCount: readInt(obj['failCount']) ?? failures.length,
    taskIds,
    succeededTaskIds,
    failures,
    taskMetaById,
    queued: obj['queued'] === true,
  };
}

function parseTaskWorkspaceInfo(raw: unknown): TaskWorkspaceInfo {
  const obj = requireJsonObject(raw, 'TaskWorkspaceInfo.fromJson');
  return {
    id: requireStringField(obj, 'id', 'TaskWorkspaceInfo.fromJson'),
    name: readString(obj['name']),
    personal: readBool(obj['personal']),
  };
}

function parseTaskBoardInfo(raw: unknown): TaskBoardInfo {
  const obj = requireJsonObject(raw, 'TaskBoardInfo.fromJson');
  const workspaceRaw = isJsonObject(obj['workspaces'])
    ? obj['workspaces']
    : isJsonObject(obj['workspace'])
      ? obj['workspace']
      : null;

  return {
    id: requireStringField(obj, 'id', 'TaskBoardInfo.fromJson'),
    name: readString(obj['name']),
    wsId: readString(obj['ws_id']),
    workspace:
      workspaceRaw !== null ? parseTaskWorkspaceInfo(workspaceRaw) : null,
  };
}

function parseTaskListInfo(raw: unknown): TaskListInfo {
  const obj = requireJsonObject(raw, 'TaskListInfo.fromJson');
  return {
    id: requireStringField(obj, 'id', 'TaskListInfo.fromJson'),
    name: readString(obj['name']),
    status: readString(obj['status']),
    archived: obj['archived'] === true || obj['deleted'] === true,
    board: isJsonObject(obj['board']) ? parseTaskBoardInfo(obj['board']) : null,
  };
}

export function parseUserTask(raw: unknown): UserTask {
  const obj = requireJsonObject(raw, 'UserTask.fromJson');
  const completedAt = readDate(obj['completed_at']);
  return {
    id: requireStringField(obj, 'id', 'UserTask.fromJson'),
    name: readString(obj['name']),
    description: readString(obj['description']),
    priority: readString(obj['priority']),
    startDate: readDate(obj['start_date']),
    endDate: readDate(obj['end_date']),
    listId: readString(obj['list_id']),
    createdAt: readDate(obj['created_at']),
    closedAt: readDate(obj['closed_at']),
    deletedAt: readDate(obj['deleted_at']),
    completed: completedAt !== null ? true : readBool(obj['completed']),
    assignees: parseTaskBoardTaskAssigneeList(obj['assignees']),
    labels: parseTaskBoardTaskLabelList(obj['labels']),
    list: isJsonObject(obj['list']) ? parseTaskListInfo(obj['list']) : null,
  };
}

export function parseUserTaskFromRpc(raw: unknown): UserTask {
  const obj = requireJsonObject(raw, 'UserTask.fromRpcJson');
  const completedAt = readDate(obj['task_completed_at']);
  return {
    id: requireStringField(obj, 'task_id', 'UserTask.fromRpcJson'),
    name: readString(obj['task_name']),
    description: readString(obj['task_description']),
    priority: readString(obj['task_priority']),
    startDate: readDate(obj['task_start_date']),
    endDate: readDate(obj['task_end_date']),
    listId: readString(obj['task_list_id']),
    createdAt: readDate(obj['task_created_at']),
    closedAt: readDate(obj['task_closed_at']),
    deletedAt: readDate(obj['task_deleted_at']),
    completed: completedAt !== null ? true : null,
    assignees: [],
    labels: [],
    list: null,
  };
}
