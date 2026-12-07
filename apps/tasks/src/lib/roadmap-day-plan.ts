/**
 * The Roadmap Day plan projection. A task on the configured Day plan board
 * leaves Tasks with exactly these fields and nothing else: no ids other than
 * the one inside the task link, no emails, descriptions or workspace details.
 */
export type DayPlanStatus = 'planned' | 'in_progress' | 'review' | 'done';

export interface DayPlanPublicItem {
  date: string;
  title: string;
  owner: { name: string; initials: string } | null;
  status: DayPlanStatus;
  progress: number;
  /** The promised time: the task's due date, as an ISO timestamp. */
  due: string | null;
  key: string | null;
  url: string;
}

/** The Day plan board the route has already checked. */
export interface DayPlanBoard {
  id: string;
  ticket_prefix: string | null;
}

/** The task row the route selects (see DAY_PLAN_TASK_SELECT). */
export interface DayPlanSourceTask {
  id: string;
  name: string;
  display_number: number | null;
  start_date: string | null;
  end_date: string | null;
  completed_at: string | null;
  closed_at: string | null;
  deleted_at: string | null;
  list: {
    board_id: string | null;
    status: string | null;
    deleted: boolean | null;
    archived: boolean | null;
  } | null;
  assignees: { user: { display_name: string | null } | null }[] | null;
}

export const DAY_PLAN_TASK_SELECT = `
  id,
  name,
  display_number,
  start_date,
  end_date,
  completed_at,
  closed_at,
  deleted_at,
  list:task_lists!inner(board_id, status, deleted, archived),
  assignees:task_assignees(user:users(display_name))
`;

/**
 * The board list stages a Day plan item may come from. Any other list
 * (documents, closed for cancelled requests, or a status added later) never
 * ships.
 */
export const DAY_PLAN_LIST_STATUSES = [
  'not_started',
  'active',
  'review',
  'done',
] as const;
const LIST_STATUSES: ReadonlySet<string> = new Set(DAY_PLAN_LIST_STATUSES);

/** Tasks read per request, newest days first; a board holds a few hundred. */
export const DAY_PLAN_ROW_LIMIT = 1000;
export const DAY_PLAN_TITLE_MAX = 200;
export const DAY_PLAN_NAME_MAX = 80;
export const DAY_PLAN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const TASKS_PUBLIC_ORIGIN = 'https://tuturuuu.com/tasks';

/** Status follows the task's board list, so the page never disagrees with it. */
export const STATUS_PROGRESS: Record<DayPlanStatus, number> = {
  planned: 0,
  in_progress: 50,
  review: 80,
  done: 100,
};

const DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: DAY_PLAN_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function publicStatus(task: DayPlanSourceTask): DayPlanStatus {
  const listStatus = task.list?.status;
  if (task.completed_at || listStatus === 'done') return 'done';
  if (listStatus === 'review') return 'review';
  if (listStatus === 'active') return 'in_progress';
  return 'planned';
}

function clip(value: string, max: number) {
  const chars = Array.from(value.trim().replace(/\s+/gu, ' '));
  return chars.length > max
    ? `${chars.slice(0, max - 1).join('')}…`
    : chars.join('');
}

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const first = Array.from(words[0] ?? '')[0] ?? '';
  const last =
    words.length > 1 ? (Array.from(words.at(-1) ?? '')[0] ?? '') : '';
  return `${first}${last}`.toLocaleUpperCase('vi');
}

/** A task due date as a UTC ISO timestamp; null when absent or invalid. */
export function dueOf(value: string | null) {
  const at = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

// A database timestamp: an ISO date, optionally with a time and offset. The
// lenient Date.parse would read "7 Dec" as a day in 2001.
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/u;

/** The calendar day of a start date in Vietnam time; null when invalid. */
export function dayOf(value: string | null) {
  const at = value && TIMESTAMP.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? DAY.format(new Date(at)) : null;
}

/** The first assignee with a display name, in name order, owns the item. */
export function ownerOf(task: DayPlanSourceTask): DayPlanPublicItem['owner'] {
  const names = (task.assignees ?? [])
    .map((assignee) => assignee.user?.display_name?.trim() ?? '')
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'vi'));
  const name = names[0];
  return name
    ? { name: clip(name, DAY_PLAN_NAME_MAX), initials: initialsOf(name) }
    : null;
}

/**
 * A task stays off the page once it is cancelled, deleted or moved away, and
 * whenever its list is not one of the four stages.
 */
function shown(board: DayPlanBoard, task: DayPlanSourceTask) {
  const list = task.list;
  return (
    !!list &&
    list.board_id === board.id &&
    !list.deleted &&
    !list.archived &&
    LIST_STATUSES.has(list.status ?? '') &&
    !task.closed_at &&
    !task.deleted_at
  );
}

/**
 * Board tasks to Day plan items. Each task sits on the day of its start date
 * in Vietnam time and only there. A day's items run in title order with
 * numbers compared as numbers, so "2. ..." comes before "10. ...".
 */
export function shapeDayPlanItems(
  board: DayPlanBoard,
  tasks: DayPlanSourceTask[]
) {
  const items: DayPlanPublicItem[] = [];
  for (const task of tasks) {
    if (!shown(board, task)) continue;
    const date = dayOf(task.start_date);
    if (!date) continue;
    const status = publicStatus(task);
    items.push({
      date,
      title: clip(task.name, DAY_PLAN_TITLE_MAX),
      owner: ownerOf(task),
      status,
      progress: STATUS_PROGRESS[status],
      due: dueOf(task.end_date),
      key:
        board.ticket_prefix && task.display_number
          ? `${board.ticket_prefix}-${task.display_number}`
          : null,
      url: `${TASKS_PUBLIC_ORIGIN}/internal/tasks/${encodeURIComponent(task.id)}`,
    });
  }
  return items.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.title.localeCompare(b.title, 'vi', { numeric: true })
  );
}
