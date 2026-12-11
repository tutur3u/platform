import type { TaskBoardStatus } from '@tuturuuu/types/primitives/TaskBoard';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';

/** Display order of status sections in every task-list picker. */
export const TASK_LIST_PICKER_STATUS_ORDER: readonly TaskBoardStatus[] = [
  'documents',
  'not_started',
  'active',
  'review',
  'done',
  'closed',
];

type PickerList = Pick<TaskList, 'id' | 'name' | 'status'> &
  Partial<Pick<TaskList, 'archived' | 'deleted' | 'position'>>;

/**
 * One status section of the picker. A section holding a single list renders
 * as one row (status icon + list name) with no header, because a header would
 * only repeat that row.
 */
export interface TaskListPickerSection<T extends PickerList = PickerList> {
  status: TaskBoardStatus;
  lists: T[];
  flatten: boolean;
}

export interface TaskListPickerSectionOptions<T extends PickerList> {
  query?: string;
  /** The current list stays visible even when it is archived. */
  selectedListId?: string | null;
  getDisplayName: (list: T) => string;
  getStatusLabel: (status: TaskBoardStatus) => string;
}

/**
 * Groups lists by status in display order, sorted by position then name.
 * Deleted lists are dropped, archived lists are dropped unless selected, and
 * a non-empty query keeps lists whose display name or status label contains
 * it (case-insensitive).
 */
export function buildTaskListPickerSections<T extends PickerList>(
  lists: readonly T[],
  {
    query = '',
    selectedListId,
    getDisplayName,
    getStatusLabel,
  }: TaskListPickerSectionOptions<T>
): TaskListPickerSection<T>[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = (list: T) => {
    if (!normalizedQuery) return true;
    return (
      getDisplayName(list).toLocaleLowerCase().includes(normalizedQuery) ||
      getStatusLabel(list.status).toLocaleLowerCase().includes(normalizedQuery)
    );
  };

  const visible = lists.filter(
    (list) =>
      !list.deleted &&
      (!list.archived || list.id === selectedListId) &&
      matches(list)
  );

  return TASK_LIST_PICKER_STATUS_ORDER.flatMap((status) => {
    const sectionLists = visible
      .filter((list) => list.status === status)
      .sort((a, b) => {
        const positionDiff = (a.position ?? 0) - (b.position ?? 0);
        if (positionDiff !== 0) return positionDiff;
        return a.name.localeCompare(b.name);
      });
    if (sectionLists.length === 0) return [];
    return [
      { status, lists: sectionLists, flatten: sectionLists.length === 1 },
    ];
  });
}

/** Lists in the order the picker renders them (numeric shortcuts follow it). */
export function flattenTaskListPickerSections<T extends PickerList>(
  sections: readonly TaskListPickerSection<T>[]
): T[] {
  return sections.flatMap((section) => section.lists);
}

export type TaskListPickerBlock<T extends PickerList = PickerList> =
  | { kind: 'rows'; sections: TaskListPickerSection<T>[] }
  | { kind: 'group'; section: TaskListPickerSection<T> };

/**
 * Merges consecutive single-list sections into one headerless block so their
 * rows sit evenly spaced, and keeps each multi-list section as its own group.
 */
export function chunkTaskListPickerSections<T extends PickerList>(
  sections: readonly TaskListPickerSection<T>[]
): TaskListPickerBlock<T>[] {
  const blocks: TaskListPickerBlock<T>[] = [];
  for (const section of sections) {
    const last = blocks.at(-1);
    if (!section.flatten) {
      blocks.push({ kind: 'group', section });
    } else if (last?.kind === 'rows') {
      last.sections.push(section);
    } else {
      blocks.push({ kind: 'rows', sections: [section] });
    }
  }
  return blocks;
}
