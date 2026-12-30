// Mirrors apps/mobile/lib/features/tasks_boards/widgets/task_priority_visuals.dart and view/task_board_detail_page_list_view_sorting.dart

import type { TaskPriority } from './types';

export type TaskPriorityTone = 'red' | 'orange' | 'yellow' | 'blue';

export type TaskPriorityLabelKey =
  | 'tasksPriorityUrgent'
  | 'tasksPriorityHigh'
  | 'tasksPriorityMedium'
  | 'tasksPriorityLow';

export interface TaskPriorityMeta {
  readonly level: TaskPriority;
  readonly rank: number;
  readonly labelKey: TaskPriorityLabelKey;
  readonly tone: TaskPriorityTone;
  readonly emphasized: boolean;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

export function parseTaskPriority(
  raw: string | null | undefined
): TaskPriority | null {
  if (raw === null || raw === undefined) return null;
  switch (raw.trim().toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
      return 'high';
    case 'normal':
      return 'normal';
    case 'low':
      return 'low';
    default:
      return null;
  }
}

export function resolveTaskPriority(
  raw: string | null | undefined
): TaskPriority {
  return parseTaskPriority(raw) ?? 'normal';
}

export function taskPriorityRank(raw: string | null | undefined): number {
  const parsed = parseTaskPriority(raw);
  if (parsed === null) return 0;
  switch (parsed) {
    case 'critical':
      return 4;
    case 'high':
      return 3;
    case 'normal':
      return 2;
    case 'low':
      return 1;
    default:
      return assertNever(parsed);
  }
}

export function getTaskPriorityMeta(
  raw: string | null | undefined
): TaskPriorityMeta {
  const level = resolveTaskPriority(raw);
  switch (level) {
    case 'critical':
      return {
        level,
        rank: 4,
        labelKey: 'tasksPriorityUrgent',
        tone: 'red',
        emphasized: true,
      };
    case 'high':
      return {
        level,
        rank: 3,
        labelKey: 'tasksPriorityHigh',
        tone: 'orange',
        emphasized: false,
      };
    case 'normal':
      return {
        level,
        rank: 2,
        labelKey: 'tasksPriorityMedium',
        tone: 'yellow',
        emphasized: false,
      };
    case 'low':
      return {
        level,
        rank: 1,
        labelKey: 'tasksPriorityLow',
        tone: 'blue',
        emphasized: false,
      };
    default:
      return assertNever(level);
  }
}
