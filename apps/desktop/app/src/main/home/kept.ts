import type { HomeMore, HomePart } from '../../shared/home.ts';
import { Refused } from '../account-web.ts';
import type { ChatRow, EventRow, Found, TaskRow } from './read.ts';

export type Part<Row> =
  | { status: 'loading' | 'failed' | 'denied' | 'elsewhere' }
  | (Found<Row> & { status: 'known'; isOld: boolean });
export type Kept = {
  askedAt: number;
  /** Home asked by itself, and an answer is missing. */
  isShort: boolean;
  /** Until then, a long answer isn't asked for again, except after a tick. */
  tasksRestTill: number;
  /** The day that the agenda is of. */
  day: string;
  events: Part<EventRow>;
  tasks: Part<TaskRow>;
  chats: Part<ChatRow>;
  week: Part<EventRow>;
  finished: Part<{ at: string }>;
  open: Part<TaskRow>;
  /** From when on it may be asked for again. */
  moreFrom: Record<HomeMore, number>;
};

export const LOADING = { status: 'loading' } as const;
export const ELSEWHERE = { status: 'elsewhere' } as const;
export const FAILED = { status: 'failed' } as const;
export const nothing = (): Kept => ({
  askedAt: -Infinity,
  isShort: false,
  tasksRestTill: -Infinity,
  day: '',
  events: LOADING,
  tasks: LOADING,
  chats: LOADING,
  week: LOADING,
  finished: LOADING,
  open: LOADING,
  moreFrom: { week: -Infinity, finished: -Infinity, open: -Infinity },
});
export const rowsOf = <Row>(part: Part<Row>): Row[] =>
  part.status === 'known' ? [...part.rows, ...(part.rest ?? [])] : [];
/** The website sent fewer open tasks than there are. */
export const isShortList = ({ tasks }: Kept) =>
  tasks.status === 'known' && tasks.total > rowsOf(tasks).length;

/**
 * The open tasks that are known, or null. The list that Home shows is the
 * newer one, so the long one only adds to it. `isPart`: some are missing, or
 * may be.
 */
export function openOf(
  kept: Kept
): { rows: TaskRow[]; isPart: boolean } | null {
  const { tasks, open } = kept;
  if (tasks.status !== 'known') return null;
  const rows = rowsOf(tasks);
  if (!isShortList(kept)) return { rows, isPart: false };
  const ids = new Set(rows.map(({ id }) => id));
  const all = [...rows, ...rowsOf(open).filter(({ id }) => !ids.has(id))];
  const isNew = open.status === 'known' && !open.isOld;
  return { rows: all, isPart: !isNew || tasks.total > all.length };
}
export const dayOf = (at: number) => new Date(at).toDateString();

export function shown<Row, Shown>(
  part: Part<Row>,
  show: (row: Row) => Shown
): HomePart<Shown> {
  if (part.status !== 'known') return { status: part.status };
  const { rows, total, isOld } = part;
  return { status: 'known', rows: rows.map(show), total, isOld };
}

/** Why the tasks beyond the short list aren't there. */
export function whyShort({ open }: Kept): 'loading' | 'failed' | undefined {
  if (open.status === 'known') return open.isOld ? 'failed' : undefined;
  const { status } = open;
  return status === 'loading' || status === 'failed' ? status : undefined;
}

export const isSignInOver = (error: unknown): boolean =>
  error instanceof Refused && error.status === 401;

/** What stays when a question brought nothing. */
export function without<Row>(part: Part<Row>, error: unknown): Part<Row> {
  // The person may not see it, so what was known of it goes too.
  if (error instanceof Refused && error.status === 403)
    return { status: 'denied' };
  if (isSignInOver(error)) return FAILED;
  return part.status === 'known'
    ? { ...part, isOld: true }
    : { status: 'failed' };
}
