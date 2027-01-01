import type { CalendarFailure, CalendarRange } from '../data/calendar-api';
import type { CalendarDay } from '../logic/calendar';

const DAY_MS = 86_400_000;

/** Counts months without gaps, so that a range of them is a range of numbers. */
export const monthOf = ({ year, month }: CalendarDay): number =>
  year * 12 + month - 1;

/**
 * What is read for some months. A day on each side covers every time zone, so
 * a page stays right when the person's zone changes.
 */
export function rangeOfMonths(first: number, last: number): CalendarRange {
  const firstDay = (index: number) =>
    Date.UTC(Math.floor(index / 12), index % 12, 1);
  return {
    start: new Date(firstDay(first) - DAY_MS),
    end: new Date(firstDay(last + 1) + DAY_MS),
  };
}

/** One month of either single events or repeating ones. */
export interface CalendarPage<T> {
  readonly items: readonly T[];
  /** When the server last answered; null when it never did. */
  readonly loadedAt: number | null;
  readonly failure: CalendarFailure | null;
  /** Rows are missing here, because they did not arrive or cannot be read. */
  readonly unread: boolean;
  readonly loading: boolean;
  /** The request whose answer this page waits for or shows. */
  readonly run: number;
}

/** The first and last month, both included. */
export type MonthRange = readonly [first: number, last: number];

export type CalendarPages<T> = ReadonlyMap<number, CalendarPage<T>>;

const emptyPage = {
  items: [],
  loadedAt: null,
  failure: null,
  unread: false,
  loading: false,
  run: 0,
} as const;

interface Timed {
  readonly startAt: Date | null;
  readonly endAt: Date | null;
}

function overlaps({ startAt, endAt }: Timed, range: CalendarRange): boolean {
  if (!startAt) return false;
  const start = startAt.getTime();
  const end = Math.max(start + 1, endAt?.getTime() ?? 0);
  return start < range.end.getTime() && end > range.start.getTime();
}

/** With the days around it, a year stays below the server's 400 days. */
export const MONTHS_PER_REQUEST = 12;

/** Neighbouring months, to be read with one request each. */
export function groupMonths(
  months: readonly number[],
  most = MONTHS_PER_REQUEST
): [number, number][] {
  const groups: [number, number][] = [];
  for (const month of months) {
    const last = groups.at(-1);
    if (last && last[1] === month - 1 && month - last[0] < most) {
      last[1] = month;
    } else groups.push([month, month]);
  }
  return groups;
}

const monthsOf = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

export function pagesToLoad<T>(
  pages: CalendarPages<T>,
  [first, last]: MonthRange,
  staleBefore: number,
  force: boolean
): number[] {
  return monthsOf(first, last).filter((month) => {
    const page = pages.get(month);
    if (!page || force) return true;
    return !page.loading && (page.loadedAt ?? 0) < staleBefore;
  });
}

export function startPages<T>(
  pages: CalendarPages<T>,
  months: readonly number[],
  run: number
): CalendarPages<T> {
  const next = new Map(pages);
  for (const month of months) {
    next.set(month, {
      ...(pages.get(month) ?? emptyPage),
      loading: true,
      run,
    });
  }
  return next;
}

/**
 * Puts an answer into the months it was read for, unless a later request took
 * them over. An empty answer is a month without events. Only when rows are
 * missing from it and none are left, the known events stay.
 */
export function fillPages<T>(
  pages: CalendarPages<T>,
  [first, last]: MonthRange,
  run: number,
  answer: { readonly items: readonly T[]; readonly unread: number },
  timed: (item: T) => Timed,
  now: number
): CalendarPages<T> {
  const next = new Map(pages);
  for (const month of monthsOf(first, last)) {
    const page = pages.get(month);
    if (page?.run !== run) continue;
    const range = rangeOfMonths(month, month);
    const items = answer.items.filter((item) => overlaps(timed(item), range));
    next.set(month, {
      items: answer.unread > 0 && items.length === 0 ? page.items : items,
      loadedAt: now,
      failure: null,
      unread: answer.unread > 0,
      loading: false,
      run,
    });
  }
  return next;
}

/**
 * A failure leaves what was read before in place. Only a refusal takes it away,
 * in every month.
 */
export function failPages<T>(
  pages: CalendarPages<T>,
  [first, last]: MonthRange,
  run: number,
  failure: CalendarFailure
): CalendarPages<T> {
  const known =
    failure === 'forbidden'
      ? [...pages].map(([month, page]): [number, CalendarPage<T>] => [
          month,
          { ...page, items: [], loadedAt: null, failure },
        ])
      : pages;
  const next = new Map(known);
  for (const month of monthsOf(first, last)) {
    const page = next.get(month);
    if (page?.run === run)
      next.set(month, { ...page, failure, loading: false });
  }
  return next;
}

/** Every item once. Where two months differ, the later answer counts. */
export function itemsOf<T>(
  pages: CalendarPages<T>,
  [first, last]: MonthRange,
  idOf: (item: T) => string
): T[] {
  const found = new Map<string, { item: T; loadedAt: number }>();
  for (const month of monthsOf(first, last)) {
    const page = pages.get(month);
    for (const item of page?.items ?? []) {
      const loadedAt = page?.loadedAt ?? 0;
      const known = found.get(idOf(item));
      if (!known || known.loadedAt < loadedAt) {
        found.set(idOf(item), { item, loadedAt });
      }
    }
  }
  return [...found.values()].map(({ item }) => item);
}

/** Replaces or, with null, removes one item wherever it is shown. */
export function changeItem<T>(
  pages: CalendarPages<T>,
  id: string,
  idOf: (item: T) => string,
  replacement: T | null
): CalendarPages<T> {
  return new Map(
    [...pages].map(([month, page]) => [
      month,
      {
        ...page,
        items: page.items.flatMap((item) =>
          idOf(item) !== id ? [item] : replacement ? [replacement] : []
        ),
      },
    ])
  );
}

/** The months that both kinds of events were read for, as ranges in order. */
export function loadedMonths(
  events: CalendarPages<unknown>,
  series: CalendarPages<unknown>
): MonthRange[] {
  const isLoaded = (pages: CalendarPages<unknown>, month: number) =>
    (pages.get(month)?.loadedAt ?? null) !== null;
  const months = [...events.keys()]
    .filter((month) => isLoaded(events, month) && isLoaded(series, month))
    .sort((a, b) => a - b);
  return groupMonths(months, Number.POSITIVE_INFINITY);
}

/** Every month that anything was read for. */
export function allMonths(pages: CalendarPages<unknown>): MonthRange {
  const months = [...pages.keys()];
  return months.length > 0
    ? [Math.min(...months), Math.max(...months)]
    : [0, -1];
}

export interface PagesStatus {
  /** Every month was answered at least once. */
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly unread: boolean;
  readonly failure: CalendarFailure | null;
}

export function statusOf<T>(
  pages: CalendarPages<T>,
  [first, last]: MonthRange
): PagesStatus {
  const shown = monthsOf(first, last).map(
    (month) => pages.get(month) ?? emptyPage
  );
  return {
    loaded: shown.every(({ loadedAt }) => loadedAt !== null),
    loading: shown.some(({ loading }) => loading),
    unread: shown.some(({ unread }) => unread),
    failure: shown.find(({ failure }) => failure)?.failure ?? null,
  };
}
