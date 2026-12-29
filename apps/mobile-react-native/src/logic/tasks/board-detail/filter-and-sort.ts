// Mirrors apps/mobile/lib/features/tasks_boards/cubit/task_board_detail_state.dart, view/task_board_detail_page_list_view_sorting.dart, view/task_board_detail_page_view_settings.dart, and view/task_board_detail_page_utils.dart

import { taskPriorityRank } from './priority';
import {
  normalizeListStatus,
  type TaskBoardDetailFilters,
  type TaskBoardList,
  type TaskBoardListSort,
  type TaskBoardTask,
  type TaskBoardViewSettings,
} from './types';

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function dateSortValue(date: Date | null): number {
  if (date === null) return 0;
  const ms = date.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function hasAdvancedTaskFilters(
  filters: TaskBoardDetailFilters
): boolean {
  return (
    filters.listIds.size > 0 ||
    filters.statuses.size > 0 ||
    filters.priorities.size > 0 ||
    filters.assigneeIds.size > 0 ||
    filters.labelIds.size > 0 ||
    filters.projectIds.size > 0 ||
    filters.undatedOnly
  );
}

export function isListHiddenByDefaultInListView(
  list: TaskBoardList | null | undefined
): boolean {
  return normalizeListStatus(list?.status) === 'documents';
}

export function isListTerminalInListView(
  list: TaskBoardList | null | undefined
): boolean {
  const status = normalizeListStatus(list?.status);
  return status === 'done' || status === 'closed';
}

export function isTaskFinished(task: TaskBoardTask): boolean {
  return (
    task.completed === true ||
    task.completedAt !== null ||
    task.closedAt !== null
  );
}

export function filterBoardTasks(
  tasks: readonly TaskBoardTask[],
  lists: readonly TaskBoardList[],
  filters: TaskBoardDetailFilters,
  searchQuery: string,
  descriptionSearchIndex: Readonly<Record<string, string>> = {}
): TaskBoardTask[] {
  const query = searchQuery.trim().toLowerCase();
  const hasSearch = query.length > 0;
  const hasAssignees = filters.assigneeIds.size > 0;
  const hasLabels = filters.labelIds.size > 0;
  const hasProjects = filters.projectIds.size > 0;
  const hasPriorities = filters.priorities.size > 0;
  const hasLists = filters.listIds.size > 0;
  const hasStatuses = filters.statuses.size > 0;
  const undatedOnly = filters.undatedOnly;

  if (
    !hasSearch &&
    !hasAssignees &&
    !hasLabels &&
    !hasProjects &&
    !hasPriorities &&
    !hasLists &&
    !hasStatuses &&
    !undatedOnly
  ) {
    return [...tasks];
  }

  const listsById = new Map<string, TaskBoardList>();
  for (const list of lists) {
    listsById.set(list.id, list);
  }

  const normalizedPriorities = new Set<string>();
  for (const priority of filters.priorities) {
    normalizedPriorities.add(priority.trim().toLowerCase());
  }

  const normalizedStatuses = new Set<string>();
  for (const status of filters.statuses) {
    normalizedStatuses.add(status.trim().toLowerCase());
  }

  return tasks.filter((task) => {
    if (hasSearch) {
      const name = (task.name ?? '').toLowerCase();
      const desc = (descriptionSearchIndex[task.id] ?? '').toLowerCase();
      if (!name.includes(query) && !desc.includes(query)) {
        return false;
      }
    }

    if (undatedOnly && (task.startDate !== null || task.endDate !== null)) {
      return false;
    }

    if (hasLists && !filters.listIds.has(task.listId)) {
      return false;
    }

    if (hasPriorities) {
      const taskPriority = (task.priority ?? 'normal').trim().toLowerCase();
      if (!normalizedPriorities.has(taskPriority)) {
        return false;
      }
    }

    if (hasStatuses) {
      const rawStatus = listsById
        .get(task.listId)
        ?.status?.trim()
        .toLowerCase();
      if (rawStatus === undefined || !normalizedStatuses.has(rawStatus)) {
        return false;
      }
    }

    if (
      hasAssignees &&
      !task.assigneeIds.some((id) => filters.assigneeIds.has(id))
    ) {
      return false;
    }

    if (hasLabels && !task.labelIds.some((id) => filters.labelIds.has(id))) {
      return false;
    }

    if (
      hasProjects &&
      !task.projectIds.some((id) => filters.projectIds.has(id))
    ) {
      return false;
    }

    return true;
  });
}

export function groupTasksByListId(
  tasks: readonly TaskBoardTask[]
): Record<string, TaskBoardTask[]> {
  const grouped: Record<string, TaskBoardTask[]> = {};
  for (const task of tasks) {
    const bucket = grouped[task.listId];
    if (bucket === undefined) {
      grouped[task.listId] = [task];
    } else {
      bucket.push(task);
    }
  }
  return grouped;
}

export function getListViewVisibleLists(
  lists: readonly TaskBoardList[],
  filters: TaskBoardDetailFilters,
  settings: TaskBoardViewSettings
): TaskBoardList[] {
  const hasExplicitListFilter =
    filters.listIds.size > 0 || filters.statuses.size > 0;
  const withoutDocuments = hasExplicitListFilter
    ? [...lists]
    : lists.filter((list) => !isListHiddenByDefaultInListView(list));

  if (settings.showCompleted || hasExplicitListFilter) {
    return withoutDocuments;
  }

  return withoutDocuments.filter((list) => !isListTerminalInListView(list));
}

export function filterTasksForListView(
  filteredTasks: readonly TaskBoardTask[],
  allLists: readonly TaskBoardList[],
  filters: TaskBoardDetailFilters,
  settings: TaskBoardViewSettings
): TaskBoardTask[] {
  const hasExplicitListFilter =
    filters.listIds.size > 0 || filters.statuses.size > 0;
  const listsById = new Map<string, TaskBoardList>();
  for (const list of allLists) {
    listsById.set(list.id, list);
  }

  const afterDocuments = hasExplicitListFilter
    ? [...filteredTasks]
    : filteredTasks.filter(
        (task) => !isListHiddenByDefaultInListView(listsById.get(task.listId))
      );

  if (settings.showCompleted || hasExplicitListFilter) {
    return afterDocuments;
  }

  const visibleListIds = new Set(
    getListViewVisibleLists(allLists, filters, settings).map((list) => list.id)
  );
  return afterDocuments.filter(
    (task) =>
      !isTaskFinished(task) &&
      (visibleListIds.has(task.listId) || !listsById.has(task.listId))
  );
}

export function getVisibleKanbanLists(
  sortedLists: readonly TaskBoardList[],
  tasksByListId: Readonly<Record<string, readonly TaskBoardTask[]>>,
  settings: TaskBoardViewSettings
): TaskBoardList[] {
  if (!settings.hideEmptyLists) return [...sortedLists];

  const visible = sortedLists.filter((list) => {
    const visibleTasks = tasksByListId[list.id] ?? [];
    return !(visibleTasks.length === 0 && list.taskCount === 0);
  });

  return visible.length === 0 ? [...sortedLists] : visible;
}

export function sortListViewTasks(
  tasks: readonly TaskBoardTask[],
  sort: TaskBoardListSort
): TaskBoardTask[] {
  return [...tasks].sort((a, b) => {
    const aClosed = a.closedAt !== null;
    const bClosed = b.closedAt !== null;
    if (aClosed !== bClosed) {
      return aClosed ? 1 : -1;
    }

    let comparison: number;
    switch (sort.field) {
      case 'name':
        comparison = compareCodeUnits(a.name ?? '', b.name ?? '');
        break;
      case 'priority': {
        const left = taskPriorityRank(a.priority);
        const right = taskPriorityRank(b.priority);
        comparison = left < right ? -1 : left > right ? 1 : 0;
        break;
      }
      case 'start_date': {
        const left = dateSortValue(a.startDate);
        const right = dateSortValue(b.startDate);
        comparison = left < right ? -1 : left > right ? 1 : 0;
        break;
      }
      case 'end_date': {
        const left = dateSortValue(a.endDate);
        const right = dateSortValue(b.endDate);
        comparison = left < right ? -1 : left > right ? 1 : 0;
        break;
      }
      case 'created_at': {
        const left = dateSortValue(a.createdAt);
        const right = dateSortValue(b.createdAt);
        comparison = left < right ? -1 : left > right ? 1 : 0;
        break;
      }
      case 'assignees': {
        const left = a.assignees.length;
        const right = b.assignees.length;
        comparison = left < right ? -1 : left > right ? 1 : 0;
        break;
      }
      default:
        return assertNever(sort.field);
    }

    return sort.ascending ? comparison : -comparison;
  });
}

export function sortDoneOrClosedListTasks(
  list: TaskBoardList,
  tasks: readonly TaskBoardTask[]
): TaskBoardTask[] {
  const status = normalizeListStatus(list.status);
  if (status !== 'done' && status !== 'closed') {
    return [...tasks];
  }
  return [...tasks].sort((a, b) => {
    const aTime = dateSortValue(
      status === 'closed' ? a.closedAt : a.completedAt
    );
    const bTime = dateSortValue(
      status === 'closed' ? b.closedAt : b.completedAt
    );
    if (aTime === bTime) return 0;
    return bTime < aTime ? -1 : 1;
  });
}
