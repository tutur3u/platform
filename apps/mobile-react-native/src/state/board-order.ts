import type { BoardTask, TaskList } from '../data/task-api';

const STATUSES = [
  'documents',
  'not_started',
  'active',
  'review',
  'done',
  'closed',
];
const rank = (status: string | null) => {
  const index = STATUSES.indexOf(status ?? '');
  return index < 0 ? STATUSES.length : index;
};
const time = (date: Date | null | undefined) => date?.getTime() ?? 0;

/** The lists as the website shows them: by status, then by position. */
export const inBoardOrder = (lists: readonly TaskList[]): TaskList[] =>
  [...lists].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) || (a.position ?? 0) - (b.position ?? 0)
  );

/**
 * The tasks as the website shows them within each list: done and closed ones
 * the latest first, all others in the order people gave them.
 */
export function inListOrder(
  tasks: readonly BoardTask[],
  lists: readonly TaskList[]
): BoardTask[] {
  const statuses = new Map(lists.map(({ id, status }) => [id, status]));
  return [...tasks].sort((a, b) => {
    // The order between lists means nothing, but it has to be a fixed one.
    if (a.listId !== b.listId) {
      return (a.listId ?? '') < (b.listId ?? '') ? -1 : 1;
    }
    const status = statuses.get(a.listId ?? '');
    if (status === 'done') return time(b.completedAt) - time(a.completedAt);
    if (status === 'closed') return time(b.closedAt) - time(a.closedAt);
    const last = Number.MAX_SAFE_INTEGER;
    return (
      (a.sortKey ?? last) - (b.sortKey ?? last) ||
      (a.createdAt && b.createdAt ? time(a.createdAt) - time(b.createdAt) : 0)
    );
  });
}
