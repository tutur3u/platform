import type { MyTask } from '../data/account-api';
import type { MyTaskItem, MyTaskSectionId } from '../features/tasks/types';
import { getMessages, type Locale } from '../l10n';

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Days follow the phone's own time zone; the server groups by its own. */
export function sectionOf(task: MyTask, now: Date): MyTaskSectionId {
  if (task.completed) return 'completed';
  if (!task.endDate) return 'noDate';
  if (task.inReview) return 'upcoming';
  if (task.endDate < now) return 'overdue';
  return sameDay(task.endDate, now) ? 'today' : 'upcoming';
}

export function toTaskItems(
  tasks: readonly MyTask[],
  locale: Locale,
  now: Date
): MyTaskItem[] {
  const m = getMessages(locale);
  const day = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
  });
  const dayOfYear = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return tasks.map((task) => ({
    id: task.id,
    title: task.title || m.connectedUntitledTask,
    section: sectionOf(task, now),
    boardId: task.boardId ?? undefined,
    boardName: task.boardName ?? undefined,
    mark: task.doneForMe ? m.taskDoneForYou : undefined,
    listName: task.listName ?? undefined,
    priority: task.priority,
    completed: task.completed,
    dueDateLabel:
      task.endDate && !task.inReview
        ? (task.endDate.getFullYear() === now.getFullYear()
            ? day
            : dayOfYear
          ).format(task.endDate)
        : undefined,
  }));
}
