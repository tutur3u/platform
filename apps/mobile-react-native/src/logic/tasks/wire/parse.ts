// Mirrors apps/mobile/lib/data/models/task_board_summary.dart, task_board_list.dart, task_board_task.dart, task_label.dart, task_external_link.dart, task_project_summary.dart, and workspace_user_option.dart

import type {
  TaskBoardList,
  TaskBoardTaskAssignee,
  TaskBoardTaskLabel,
  TaskBoardTaskProject,
} from '../board-detail';
import type { TaskBoardSummary } from '../boards';
import {
  isJsonObject,
  readBool,
  readDate,
  readFlexibleInt,
  readInt,
  readNonEmptyTrimmedString,
  readString,
  readTrimmedString,
  readUniqueIdList,
  requireJsonObject,
  requireNonEmptyTrimmedString,
} from './json';
import type {
  TaskExternalLink,
  TaskRelationshipSummary,
  TaskVirtualAssignee,
  WireTaskBoardTask,
} from './types';

export function parseTaskBoardSummary(raw: unknown): TaskBoardSummary {
  const obj = requireJsonObject(raw, 'TaskBoardSummary.fromSummaryJson');
  return {
    id: requireNonEmptyTrimmedString(
      obj,
      'id',
      'TaskBoardSummary.fromSummaryJson'
    ),
    wsId: requireNonEmptyTrimmedString(
      obj,
      'ws_id',
      'TaskBoardSummary.fromSummaryJson'
    ),
    name: readNonEmptyTrimmedString(obj['name']),
    icon: readString(obj['icon']),
    ticketPrefix: readTrimmedString(obj['ticket_prefix']),
    createdAt: readDate(obj['created_at']),
    archivedAt: readDate(obj['archived_at']),
    deletedAt: readDate(obj['deleted_at']),
    listCount:
      readFlexibleInt(obj['list_count']) ??
      readFlexibleInt(obj['listCount']) ??
      0,
    taskCount:
      readFlexibleInt(obj['task_count']) ??
      readFlexibleInt(obj['taskCount']) ??
      0,
  };
}

export function parseTaskBoardSummaryFromNested(
  raw: unknown
): TaskBoardSummary {
  const obj = requireJsonObject(raw, 'TaskBoardSummary.fromJson');
  const taskLists = Array.isArray(obj['task_lists']) ? obj['task_lists'] : [];
  let computedTaskCount = 0;
  for (const list of taskLists) {
    if (isJsonObject(list) && Array.isArray(list['tasks'])) {
      computedTaskCount += list['tasks'].length;
    }
  }
  return {
    id: requireNonEmptyTrimmedString(obj, 'id', 'TaskBoardSummary.fromJson'),
    wsId: requireNonEmptyTrimmedString(
      obj,
      'ws_id',
      'TaskBoardSummary.fromJson'
    ),
    name: readNonEmptyTrimmedString(obj['name']),
    icon: readString(obj['icon']),
    ticketPrefix: readTrimmedString(obj['ticket_prefix']),
    createdAt: readDate(obj['created_at']),
    archivedAt: readDate(obj['archived_at']),
    deletedAt: readDate(obj['deleted_at']),
    listCount: taskLists.length,
    taskCount: computedTaskCount,
  };
}

export function parseTaskBoardList(raw: unknown): TaskBoardList {
  const obj = requireJsonObject(raw, 'TaskBoardList.fromJson');
  return {
    id: requireNonEmptyTrimmedString(obj, 'id', 'TaskBoardList.fromJson'),
    boardId: requireNonEmptyTrimmedString(
      obj,
      'board_id',
      'TaskBoardList.fromJson'
    ),
    name: readTrimmedString(obj['name']),
    status: readTrimmedString(obj['status']),
    color: readTrimmedString(obj['color']),
    position: readFlexibleInt(obj['position']),
    archived: readBool(obj['archived']) ?? false,
    taskCount:
      readFlexibleInt(obj['task_count']) ?? readFlexibleInt(obj['taskCount']),
  };
}

export function parseTaskBoardTaskAssignee(
  raw: unknown
): TaskBoardTaskAssignee {
  const obj = requireJsonObject(raw, 'TaskBoardTaskAssignee.fromJson');
  return {
    id: requireNonEmptyTrimmedString(
      obj,
      'id',
      'TaskBoardTaskAssignee.fromJson'
    ),
    displayName: readTrimmedString(obj['display_name']),
    email: readTrimmedString(obj['email']),
    avatarUrl: readTrimmedString(obj['avatar_url']),
  };
}

export function parseTaskBoardTaskAssigneeList(
  raw: unknown
): TaskBoardTaskAssignee[] {
  if (!Array.isArray(raw)) return [];
  const result: TaskBoardTaskAssignee[] = [];
  for (const row of raw) {
    if (!isJsonObject(row)) continue;
    const target = isJsonObject(row['user']) ? row['user'] : row;
    if (readNonEmptyTrimmedString(target['id']) !== null) {
      result.push(parseTaskBoardTaskAssignee(target));
    }
  }
  return result;
}

export function parseTaskBoardTaskLabel(raw: unknown): TaskBoardTaskLabel {
  const obj = requireJsonObject(raw, 'TaskBoardTaskLabel.fromJson');
  const labelObj = isJsonObject(obj['label']) ? obj['label'] : obj;
  return {
    id: requireNonEmptyTrimmedString(
      labelObj,
      'id',
      'TaskBoardTaskLabel.fromJson'
    ),
    name: readTrimmedString(labelObj['name']),
    color: readTrimmedString(labelObj['color']),
  };
}

export function parseTaskBoardTaskLabelList(
  raw: unknown
): TaskBoardTaskLabel[] {
  if (!Array.isArray(raw)) return [];
  const result: TaskBoardTaskLabel[] = [];
  for (const row of raw) {
    if (!isJsonObject(row)) continue;
    const target = isJsonObject(row['label']) ? row['label'] : row;
    if (readNonEmptyTrimmedString(target['id']) !== null) {
      result.push(parseTaskBoardTaskLabel(row));
    }
  }
  return result;
}

export function parseTaskBoardTaskProject(raw: unknown): TaskBoardTaskProject {
  const obj = requireJsonObject(raw, 'TaskBoardTaskProject.fromJson');
  const projectObj = isJsonObject(obj['project']) ? obj['project'] : obj;
  return {
    id: requireNonEmptyTrimmedString(
      projectObj,
      'id',
      'TaskBoardTaskProject.fromJson'
    ),
    name: readTrimmedString(projectObj['name']),
  };
}

export function parseTaskRelationshipSummary(
  raw: unknown
): TaskRelationshipSummary {
  if (!isJsonObject(raw)) {
    return {
      parentTaskId: null,
      childCount: 0,
      blockedByCount: 0,
      blockingCount: 0,
      relatedCount: 0,
    };
  }
  return {
    parentTaskId: readNonEmptyTrimmedString(raw['parent_task_id']),
    childCount: readInt(raw['child_count']) ?? 0,
    blockedByCount: readInt(raw['blocked_by_count']) ?? 0,
    blockingCount: readInt(raw['blocking_count']) ?? 0,
    relatedCount: readInt(raw['related_count']) ?? 0,
  };
}

export function parseTaskExternalLink(raw: unknown): TaskExternalLink | null {
  if (!isJsonObject(raw)) return null;
  const url = readNonEmptyTrimmedString(raw['url']);
  if (url === null) return null;
  const kind = readNonEmptyTrimmedString(raw['kind']);
  const label = readNonEmptyTrimmedString(raw['title'] ?? raw['label']);
  return {
    kind: kind !== null ? kind.toLowerCase() : 'link',
    url,
    label,
  };
}

export function parseTaskVirtualAssignees(raw: unknown): TaskVirtualAssignee[] {
  if (!Array.isArray(raw)) return [];
  const items: TaskVirtualAssignee[] = [];
  for (const entry of raw) {
    if (!isJsonObject(entry)) continue;
    const key = readNonEmptyTrimmedString(entry['key']);
    const displayName = readNonEmptyTrimmedString(entry['display_name']);
    const rawPos = entry['position'];
    const position =
      typeof rawPos === 'number' && Number.isInteger(rawPos) ? rawPos : 0;
    if (key !== null || displayName !== null) {
      items.push({ key, displayName, position });
    }
  }
  items.sort((a, b) => a.position - b.position);
  return items;
}

export function parseTaskBoardTask(raw: unknown): WireTaskBoardTask {
  const obj = requireJsonObject(raw, 'TaskBoardTask.fromJson');
  const id = requireNonEmptyTrimmedString(obj, 'id', 'TaskBoardTask.fromJson');
  const listId = requireNonEmptyTrimmedString(
    obj,
    'list_id',
    'TaskBoardTask.fromJson'
  );

  const assigneeIds = readUniqueIdList(obj['assignee_ids']);
  const labelIds = readUniqueIdList(obj['label_ids']);
  const projectIds = readUniqueIdList(obj['project_ids']);
  const assignees = parseTaskBoardTaskAssigneeList(obj['assignees']);
  const labels = parseTaskBoardTaskLabelList(obj['labels']);
  const projects: TaskBoardTaskProject[] = [];
  if (Array.isArray(obj['projects'])) {
    for (const item of obj['projects']) {
      if (isJsonObject(item)) {
        projects.push(parseTaskBoardTaskProject(item));
      }
    }
  }

  const normalizedAssigneeIds =
    assigneeIds.length > 0 ? assigneeIds : assignees.map((a) => a.id);
  const normalizedLabelIds =
    labelIds.length > 0 ? labelIds : labels.map((l) => l.id);
  const normalizedProjectIds =
    projectIds.length > 0 ? projectIds : projects.map((p) => p.id);

  const rawLinks = obj['task_resources'] ?? obj['external_links'];
  const externalLinks: TaskExternalLink[] = [];
  if (Array.isArray(rawLinks)) {
    for (const item of rawLinks) {
      const parsed = parseTaskExternalLink(item);
      if (parsed !== null) externalLinks.push(parsed);
    }
  }

  return {
    id,
    listId,
    displayNumber: readInt(obj['display_number']),
    sortKey: readInt(obj['sort_key']),
    isPersonalExternal: obj['is_personal_external'] === true,
    name: readTrimmedString(obj['name']),
    description: readTrimmedString(obj['description']),
    priority: readTrimmedString(obj['priority']),
    completed: readBool(obj['completed']),
    startDate: readDate(obj['start_date']),
    endDate: readDate(obj['end_date']),
    createdAt: readDate(obj['created_at']),
    completedAt: readDate(obj['completed_at']),
    closedAt: readDate(obj['closed_at']),
    estimationPoints: readInt(obj['estimation_points']),
    assigneeIds: normalizedAssigneeIds,
    labelIds: normalizedLabelIds,
    projectIds: normalizedProjectIds,
    assignees:
      assignees.length > 0
        ? assignees
        : normalizedAssigneeIds.map((itemId) => ({
            id: itemId,
            displayName: null,
            email: null,
            avatarUrl: null,
          })),
    labels:
      labels.length > 0
        ? labels
        : normalizedLabelIds.map((itemId) => ({
            id: itemId,
            name: null,
            color: null,
          })),
    projects:
      projects.length > 0
        ? projects
        : normalizedProjectIds.map((itemId) => ({
            id: itemId,
            name: null,
          })),
    relationshipSummary: parseTaskRelationshipSummary(
      obj['relationship_summary']
    ),
    needsUser: readBool(obj['needs_user']),
    needsUserReason: readNonEmptyTrimmedString(obj['needs_user_reason']),
    blockedReason: readNonEmptyTrimmedString(obj['blocked_reason']),
    externalLinks,
    fleetStatus: readNonEmptyTrimmedString(obj['fleet_status']),
    externalKey: readNonEmptyTrimmedString(obj['external_key']),
    updatedAt: readDate(obj['updated_at']),
    legacyLastUpdate: readDate(obj['legacy_last_update']),
    virtualAssignees: parseTaskVirtualAssignees(
      obj['virtual_assignees'] ?? obj['agent_assignees']
    ),
  };
}
