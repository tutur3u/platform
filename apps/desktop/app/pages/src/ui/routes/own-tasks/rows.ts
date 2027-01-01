import { daysBetween } from '../../../../../src/page/dates';
import { waitingBelow } from '../../../../../src/page/family';
import { SIDE_COLOURS, type SideColour } from '../../../../../src/shared/side/list';
import type { List, TaskRow } from './calls';

export const PRIORITIES = ['critical', 'high', 'normal', 'low'] as const;

/** The server knows more colours than there are to choose from here. */
const NEAREST: Record<string, SideColour> = {
  YELLOW: 'orange',
  PINK: 'red',
  INDIGO: 'purple',
  CYAN: 'blue',
};
export const colourOf = (colour: string): SideColour =>
  NEAREST[colour] ??
  SIDE_COLOURS.find((one) => one === colour.toLowerCase()) ??
  'gray';

/** What the page shows: one of these, or the ID of a list. */
const FIXED = ['open', 'done', 'trash', 'new'];
export const isFixed = (at: string): boolean => FIXED.includes(at);

const isClosed = ({ status }: List) => status === 'done' || status === 'closed';
/** The app's own "Done" list holds nothing here: a done task stays put. */
export const shownLists = (lists: readonly List[], at: string): List[] =>
  lists.filter((list) => !isClosed(list) || list.open > 0 || list.id === at);
/** Where a new task goes when nobody names a list. */
export const firstList = (lists: readonly List[]): List | undefined =>
  lists.find((list) => !isClosed(list)) ?? lists[0];

/** A task that waits for a review shows its due date only if somebody wants it. */
export const showsDue = (list: List | undefined, wanted: boolean): boolean =>
  list?.status !== 'review' || wanted;
export const isLate = ({ end }: Pick<TaskRow, 'end'>, now: Date): boolean =>
  end !== null && end < now.getTime();

export const GROUPS = ['late', 'today', 'later', 'noDate', 'inReview'] as const;
export type Group = (typeof GROUPS)[number];
export function groupOf(end: number | null, isShown: boolean, now: Date): Group {
  // Its date is hidden, so nothing is said about it.
  if (!isShown) return 'inReview';
  if (end === null) return 'noDate';
  if (isLate({ end }, now)) return 'late';
  return daysBetween(now, new Date(end)) === 0 ? 'today' : 'later';
}

/** Open tasks by when they are due, in the order of `rows`. Empty groups are left out. */
export function grouped<Row extends TaskRow>(
  rows: readonly Row[],
  now: Date,
  isShown: (row: Row) => boolean,
  /** Another date than its own, such as one of a subtask that is folded in. */
  endOf: (row: Row) => number | null = ({ end }) => end
): [Group, Row[]][] {
  const found = Map.groupBy(rows, (row) =>
    groupOf(endOf(row), isShown(row), now)
  );
  return GROUPS.flatMap((group): [Group, Row[]][] => {
    const some = found.get(group);
    return some ? [[group, some]] : [];
  });
}

/** The first date of a task and of what waits below it, folded in or not. */
export function firstDue(
  task: TaskRow,
  waits: ReadonlyMap<string, readonly TaskRow[]>,
  isShown: (row: TaskRow) => boolean
): number | null {
  const dates = [task, ...waitingBelow(task.id, waits)]
    .filter(isShown)
    .flatMap(({ end }) => (end === null ? [] : [end]));
  return dates.length > 0 ? Math.min(...dates) : null;
}
