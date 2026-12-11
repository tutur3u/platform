/**
 * The content-region placeholder for a Tasks page, chosen from the path being
 * opened so the skeleton has the destination's layout.
 *
 * - `board`: a board, the board and task entry points (which open the entry
 *   board) and a task page (which opens the task over its board).
 * - `composer`: the new-task composer.
 * - `calendar`: the task calendar.
 * - `list`: every other workspace page (cycles, planning, progress, goals,
 *   analytics, leaderboard).
 */
export type TasksLoadingShape = 'board' | 'composer' | 'calendar' | 'list';

const LOCALES = new Set(['en', 'vi']);

/** Top-level pages that render outside the workspace shell. */
const SHELLLESS_SEGMENTS = new Set([
  'login',
  'verify-token',
  'shared',
  'task-link-preview',
]);

/**
 * Path segments without the query, hash and an `en`/`vi` prefix. The caller
 * passes an app-relative pathname (no `/tasks` mount base).
 */
export function tasksPathSegments(pathname: string): string[] {
  const end = pathname.search(/[?#]/u);
  const path = end === -1 ? pathname : pathname.slice(0, end);
  const segments = path.split('/').filter(Boolean);
  return segments[0] && LOCALES.has(segments[0]) ? segments.slice(1) : segments;
}

/** Whether the page at `pathname` renders inside the workspace shell. */
export function rendersInWorkspaceShell(pathname: string): boolean {
  const [workspace] = tasksPathSegments(pathname);
  return !!workspace && !SHELLLESS_SEGMENTS.has(workspace);
}

export function tasksLoadingShape(pathname: string): TasksLoadingShape {
  const [, section, child] = tasksPathSegments(pathname);
  if (!section || section === 'boards') return 'board';
  if (section === 'tasks') return child === 'new' ? 'composer' : 'board';
  if (section === 'calendar') return 'calendar';
  return 'list';
}
