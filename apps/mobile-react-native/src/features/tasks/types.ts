import type { SubtaskProgress } from './subtasks';
import type { SorbetHueName } from '../../ui';
import { getMessages, type Locale } from '../../l10n';

export type TaskPriority = 'critical' | 'high' | 'normal' | 'low' | null;
export type MyTaskSectionId =
  | 'overdue'
  | 'today'
  | 'upcoming'
  | 'noDate'
  | 'completed';

export interface MyTaskLabel {
  id: string;
  name: string;
  tone?: SorbetHueName;
}

export interface MyTaskItem {
  subtaskProgress?: SubtaskProgress;
  id: string;
  title: string;
  section: MyTaskSectionId;
  boardId?: string;
  boardName?: string;
  listName?: string;
  /** What else to know about it, in a few words. */
  mark?: string;
  dueDateLabel?: string;
  priority: TaskPriority;
  labels?: readonly MyTaskLabel[];
  completed?: boolean;
  /** A change to it is on its way. */
  pending?: boolean;
}

export function priorityLabel(priority: TaskPriority, locale: Locale): string {
  const m = getMessages(locale);
  switch (priority) {
    case 'critical':
      return m.tasksPriorityUrgent;
    case 'high':
      return m.tasksPriorityHigh;
    case 'normal':
      return m.tasksPriorityMedium;
    case 'low':
      return m.tasksPriorityLow;
    case null:
      return m.tasksPriorityNone;
  }
}

export function priorityTone(priority: TaskPriority): SorbetHueName {
  switch (priority) {
    case 'critical':
      return 'red';
    case 'high':
      return 'orange';
    case 'normal':
      return 'yellow';
    case 'low':
      return 'blue';
    case null:
      return 'gray';
  }
}
