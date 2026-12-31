import type { SubtaskProgress } from '../tasks/subtasks';
import type { IconName, SorbetHueName } from '../../ui';
import type { TaskPriority } from '../tasks/types';

export type BoardFilter = 'all' | 'active' | 'archived' | 'recentlyDeleted';
export type BoardSort =
  | 'default'
  | 'nameAsc'
  | 'nameDesc'
  | 'newest'
  | 'oldest';
export type BoardAction =
  | 'edit'
  | 'duplicate'
  | 'archive'
  | 'unarchive'
  | 'delete'
  | 'restore'
  | 'deleteForever';

export interface BoardSummary {
  id: string;
  name: string | null;
  ticketPrefix?: string;
  icon?: IconName;
  archived?: boolean;
  recentlyDeleted?: boolean;
  taskCount?: number;
}

export interface BoardListColumn {
  id: string;
  name: string;
  tone?: SorbetHueName;
  /** Takes no tasks from other lists. */
  archived?: boolean;
}

export interface BoardAssignee {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface BoardLabel {
  id: string;
  name: string;
  tone?: SorbetHueName;
}

export interface BoardTaskItem {
  subtaskProgress?: SubtaskProgress;
  id: string;
  listId: string;
  title: string;
  description?: string;
  priority: TaskPriority;
  startDateLabel?: string | null;
  endDateLabel?: string | null;
  completed?: boolean;
  assignees?: readonly BoardAssignee[];
  labels?: readonly BoardLabel[];
}

export interface RelatedTaskLink {
  boardId?: string | null;
  id: string;
  title: string;
  relationLabel: string;
}

export type BoardViewMode = 'kanban' | 'list';
