import type { ExternalTaskSortBy } from '@tuturuuu/internal-api/tasks';
import type { Task } from '@tuturuuu/types/primitives/Task';

function getTaskTime(value: string | null | undefined) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function compareNullableTaskTime(
  a: string | null | undefined,
  b: string | null | undefined,
  ascending: boolean
) {
  const aTime = getTaskTime(a);
  const bTime = getTaskTime(b);

  if (aTime === null && bTime === null) return 0;
  if (aTime === null) return 1;
  if (bTime === null) return -1;

  return ascending ? aTime - bTime : bTime - aTime;
}

function getExternalSourceSortText(task: Task) {
  return [
    task.source_workspace_name,
    task.source_board_name,
    task.source_list_name,
    task.name,
  ]
    .filter(Boolean)
    .join(' / ')
    .toLowerCase();
}

export function sortExternalTasks(
  tasks: Task[],
  sortBy: ExternalTaskSortBy,
  locale: string
) {
  return [...tasks].sort((a, b) => {
    switch (sortBy) {
      case 'created-asc':
        return (
          compareNullableTaskTime(a.created_at, b.created_at, true) ||
          a.name.localeCompare(b.name, locale)
        );
      case 'due-asc':
        return (
          compareNullableTaskTime(a.end_date, b.end_date, true) ||
          compareNullableTaskTime(a.created_at, b.created_at, false) ||
          a.name.localeCompare(b.name, locale)
        );
      case 'name-asc':
        return (
          a.name.localeCompare(b.name, locale) ||
          compareNullableTaskTime(a.created_at, b.created_at, false)
        );
      case 'source-asc':
        return (
          getExternalSourceSortText(a).localeCompare(
            getExternalSourceSortText(b),
            locale
          ) || compareNullableTaskTime(a.created_at, b.created_at, false)
        );
      default:
        return (
          compareNullableTaskTime(a.created_at, b.created_at, false) ||
          a.name.localeCompare(b.name, locale)
        );
    }
  });
}
