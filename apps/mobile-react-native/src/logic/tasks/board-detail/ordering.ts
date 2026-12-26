// Mirrors apps/mobile/lib/features/tasks_boards/utils/kanban_task_order.dart, cubit/task_board_detail_task_placement.dart, view/task_board_detail_page_utils.dart, and view/task_board_detail_page_board_layout.dart

import {
  normalizeListStatus,
  type TaskBoardList,
  type TaskBoardTask,
  type TaskListStatus,
} from './types';

export const SORT_KEY_SPACING = 1_000_000;
export const MAX_SORT_KEY = 9_007_199_254_740_991;

export const KANBAN_LIST_STATUS_ORDER: readonly TaskListStatus[] = [
  'documents',
  'not_started',
  'active',
  'review',
  'done',
  'closed',
];

export const LIST_VIEW_STATUS_ORDER: readonly TaskListStatus[] = [
  'active',
  'review',
  'not_started',
  'documents',
  'done',
  'closed',
];

export interface TaskMovePlan {
  readonly targetListId: string;
  readonly targetIndex: number;
  readonly sortKeys: Readonly<Record<string, number>>;
  readonly previousTaskId: string | null;
  readonly nextTaskId: string | null;
}

export interface PlanKanbanTaskMoveInput {
  readonly task: TaskBoardTask;
  readonly sourceListId: string | null;
  readonly targetListId: string;
  readonly targetListTasks: readonly TaskBoardTask[];
  readonly beforeTaskId?: string | null;
  readonly positionCard?: boolean;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function sortListsByPosition(
  lists: readonly TaskBoardList[]
): TaskBoardList[] {
  return [...lists].sort((a, b) => {
    const aPos = a.position ?? 0;
    const bPos = b.position ?? 0;
    if (aPos !== bPos) return aPos < bPos ? -1 : 1;
    const aName = (a.name ?? '').toLowerCase();
    const bName = (b.name ?? '').toLowerCase();
    return compareCodeUnits(aName, bName);
  });
}

function groupAndOrderLists(
  lists: readonly TaskBoardList[],
  statusOrder: readonly TaskListStatus[],
  reverseWithinStatus: boolean
): TaskBoardList[] {
  if (lists.length <= 1) return [...lists];

  const byStatus = new Map<string, TaskBoardList[]>();
  for (const list of lists) {
    const normalized = normalizeListStatus(list.status) ?? 'active';
    const bucket = byStatus.get(normalized);
    if (bucket === undefined) {
      byStatus.set(normalized, [list]);
    } else {
      bucket.push(list);
    }
  }

  const sorted: TaskBoardList[] = [];
  for (const status of statusOrder) {
    const statusLists = byStatus.get(status);
    if (statusLists === undefined || statusLists.length === 0) continue;
    byStatus.delete(status);
    const ordered = sortListsByPosition(statusLists);
    if (reverseWithinStatus) ordered.reverse();
    sorted.push(...ordered);
  }

  if (byStatus.size > 0) {
    const remainingStatuses = [...byStatus.keys()].sort(compareCodeUnits);
    for (const status of remainingStatuses) {
      const statusLists = byStatus.get(status);
      if (statusLists === undefined || statusLists.length === 0) continue;
      const ordered = sortListsByPosition(statusLists);
      if (reverseWithinStatus) ordered.reverse();
      sorted.push(...ordered);
    }
  }

  return sorted;
}

export function sortListsByStatusOrder(
  lists: readonly TaskBoardList[]
): TaskBoardList[] {
  return groupAndOrderLists(lists, KANBAN_LIST_STATUS_ORDER, false);
}

export function sortListsForListView(
  lists: readonly TaskBoardList[]
): TaskBoardList[] {
  return groupAndOrderLists(lists, LIST_VIEW_STATUS_ORDER, true);
}

export function canCreateListInStatus(
  lists: readonly TaskBoardList[],
  status: string | null | undefined,
  excludingListId?: string | null
): boolean {
  const normalized = normalizeListStatus(status);
  if (normalized === null || normalized !== 'closed') return true;
  return !lists.some(
    (list) =>
      list.id !== excludingListId &&
      normalizeListStatus(list.status) === 'closed'
  );
}

export function nextListPositionForStatus(
  lists: readonly TaskBoardList[],
  status: string
): number {
  const targetStatus = normalizeListStatus(status) ?? 'active';
  const statusLists = sortListsByPosition(
    lists.filter(
      (item) => (normalizeListStatus(item.status) ?? 'active') === targetStatus
    )
  );
  let maxPosition = -1;
  for (const item of statusLists) {
    if (item.position !== null && item.position > maxPosition) {
      maxPosition = item.position;
    }
  }
  return maxPosition + 1;
}

export function computeListReorderPositions(
  lists: readonly TaskBoardList[],
  listId: string,
  delta: number
): Record<string, number> {
  const target = lists.find((item) => item.id === listId);
  if (target === undefined) return {};
  const currentStatus = normalizeListStatus(target.status) ?? 'active';
  if (currentStatus === 'closed') return {};

  const statusLists = sortListsByPosition(
    lists.filter(
      (item) => (normalizeListStatus(item.status) ?? 'active') === currentStatus
    )
  );
  const currentIndex = statusLists.findIndex((item) => item.id === listId);
  if (currentIndex === -1) return {};

  const newIndex = currentIndex + delta;
  if (newIndex < 0 || newIndex >= statusLists.length) return {};

  const reordered = [...statusLists];
  const [moving] = reordered.splice(currentIndex, 1);
  if (moving === undefined) return {};
  reordered.splice(newIndex, 0, moving);

  const updates: Record<string, number> = {};
  for (let i = 0; i < reordered.length; i += 1) {
    const item = reordered[i];
    if (item !== undefined && item.position !== i) {
      updates[item.id] = i;
    }
  }
  return updates;
}

export function compareKanbanTasks(a: TaskBoardTask, b: TaskBoardTask): number {
  if (a.sortKey === null || b.sortKey === null) {
    if (a.sortKey !== b.sortKey) {
      return a.sortKey === null ? 1 : -1;
    }
  } else if (a.sortKey !== b.sortKey) {
    return a.sortKey < b.sortKey ? -1 : 1;
  }

  const aCreated = a.createdAt?.getTime() ?? 0;
  const bCreated = b.createdAt?.getTime() ?? 0;
  if (aCreated === bCreated) return 0;
  return bCreated < aCreated ? -1 : 1;
}

function keyBetween(left: number, right: number | null): number {
  if (left === 0 && (right === null || right === MAX_SORT_KEY)) {
    return SORT_KEY_SPACING;
  }
  const gap = (right ?? MAX_SORT_KEY) - left;
  return left + Math.min(SORT_KEY_SPACING, Math.floor(gap / 2));
}

export function computeKanbanPlacementKeys(
  others: readonly TaskBoardTask[],
  taskId: string,
  index: number
): Record<string, number> {
  const clampedIndex = Math.max(0, Math.min(others.length, Math.trunc(index)));
  let start = clampedIndex;
  let end = clampedIndex;
  let left: number | null =
    start === 0 ? 0 : (others[start - 1]?.sortKey ?? null);
  let right: number | null =
    end === others.length ? MAX_SORT_KEY : (others[end]?.sortKey ?? null);

  if (left !== null && (right === null || right - left > 1)) {
    return { [taskId]: keyBetween(left, right) };
  }

  // Null keys sort after persisted keys; expand over unkeyed predecessors only.
  while (left === null && start > 0) {
    start -= 1;
    left = start === 0 ? 0 : (others[start - 1]?.sortKey ?? null);
  }

  let resolvedLeft = left ?? 0;
  while ((right ?? MAX_SORT_KEY) - resolvedLeft <= end - start + 1) {
    if (end < others.length) {
      end += 1;
      right =
        end === others.length ? MAX_SORT_KEY : (others[end]?.sortKey ?? null);
    } else if (start > 0) {
      start -= 1;
      left = start === 0 ? 0 : (others[start - 1]?.sortKey ?? null);
      resolvedLeft = left ?? 0;
    } else {
      break;
    }
  }

  const ids: string[] = [];
  for (let i = start; i < clampedIndex; i += 1) {
    const item = others[i];
    if (item !== undefined) ids.push(item.id);
  }
  ids.push(taskId);
  for (let i = clampedIndex; i < end; i += 1) {
    const item = others[i];
    if (item !== undefined) ids.push(item.id);
  }

  const available = (right ?? MAX_SORT_KEY) - resolvedLeft;
  const step = Math.min(
    SORT_KEY_SPACING,
    Math.floor(available / (ids.length + 1))
  );
  const result: Record<string, number> = {};
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (id !== undefined) {
      result[id] = resolvedLeft + (i + 1) * step;
    }
  }
  return result;
}

export function planKanbanTaskMove(
  input: PlanKanbanTaskMoveInput
): TaskMovePlan | null {
  const positionCard = input.positionCard ?? false;
  if (!positionCard && input.sourceListId === input.targetListId) {
    return null;
  }

  const needsOrdering = positionCard || input.task.isPersonalExternal;
  const otherTasks = [...input.targetListTasks].sort(compareKanbanTasks);
  const sourceIndex = otherTasks.findIndex((item) => item.id === input.task.id);
  if (sourceIndex !== -1) {
    otherTasks.splice(sourceIndex, 1);
  }

  const beforeTaskId = input.beforeTaskId ?? null;
  const targetIndex =
    beforeTaskId === null
      ? otherTasks.length
      : otherTasks.findIndex((item) => item.id === beforeTaskId);

  if (needsOrdering && (targetIndex < 0 || sourceIndex === targetIndex)) {
    return null;
  }

  const rawSortKeys =
    needsOrdering && otherTasks.length > 0
      ? computeKanbanPlacementKeys(otherTasks, input.task.id, targetIndex)
      : {};

  let sortKeys: Record<string, number>;
  if (input.task.isPersonalExternal) {
    const ownKey = rawSortKeys[input.task.id];
    sortKeys = ownKey !== undefined ? { [input.task.id]: ownKey } : {};
  } else {
    sortKeys = rawSortKeys;
  }

  const prevTask = targetIndex > 0 ? otherTasks[targetIndex - 1] : undefined;
  const nextTask =
    targetIndex < otherTasks.length ? otherTasks[targetIndex] : undefined;

  return {
    targetListId: input.targetListId,
    targetIndex,
    sortKeys,
    previousTaskId: prevTask?.id ?? null,
    nextTaskId: nextTask?.id ?? null,
  };
}
