// Which board list a task belongs in when somebody ticks it or takes the tick
// back. This file has no imports, so that the website, the desktop app and the
// phone app can each load it as it is.

export interface FinishableList {
  readonly id: string;
  readonly status: string | null;
  readonly position?: number | null;
  readonly archived?: boolean | null;
  readonly deleted?: boolean | null;
}

/** In the order in which a reopened task looks for a list. */
const OPEN_STATUSES = ['not_started', 'active', 'review'];

/** Work that is not finished. A `documents` list holds no work. */
export function isTaskBoardOpenStatus(status: string | null | undefined) {
  return typeof status === 'string' && OPEN_STATUSES.includes(status);
}

/** The lists that take tasks, as the board shows them. */
function liveLists<T extends FinishableList>(lists: readonly T[]): T[] {
  const place = ({ position }: T) => position ?? Number.MAX_SAFE_INTEGER;
  return lists
    .filter((list) => !list.deleted && !list.archived)
    .sort((a, b) => place(a) - place(b) || (a.id < b.id ? -1 : 1));
}

/**
 * Where a ticked task goes: the board's default done list, or else its first
 * `done` list. Never a `closed` list, because that often means "won't do". Null
 * when the board has none. The app then says so and moves nothing.
 */
export function listForDone<T extends FinishableList>(
  lists: readonly T[],
  defaultDoneListId?: string | null
): T | null {
  const done = liveLists(lists).filter(({ status }) => status === 'done');
  return done.find(({ id }) => id === defaultDoneListId) ?? done[0] ?? null;
}

/**
 * Where a task goes when its tick is taken back: the list it came from, while
 * that is still open, or else the first list that is not started, then active,
 * then in review. Null when the board has no open list.
 */
export function listForReopen<T extends FinishableList>(
  lists: readonly T[],
  fromListId?: string | null
): T | null {
  const open = liveLists(lists).filter(({ status }) =>
    isTaskBoardOpenStatus(status)
  );
  const from = open.find(({ id }) => id === fromListId);
  if (from) return from;
  for (const wanted of OPEN_STATUSES) {
    const first = open.find(({ status }) => status === wanted);
    if (first) return first;
  }
  return null;
}
