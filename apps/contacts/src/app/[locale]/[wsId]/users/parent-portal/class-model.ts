import type { ParentPortalPreviewItem } from './api';
import type {
  BlockedReport,
  ClassFamilies,
  ClassFamily,
  ClassItem,
} from './class-api';
import { isSelectable } from './selection';

/** The columns staff publish by. */
export const GROUPS = ['report', 'daily', 'mark', 'invoice'] as const;
export type Group = (typeof GROUPS)[number];
export const MARKS = ['all', 'homework', 'exam'] as const;
export type Marks = (typeof MARKS)[number];
export const STATUSES = [
  'approved',
  'waiting',
  'changed',
  'pending',
  'sent',
  'seen',
  'withdrawn',
  'unavailable',
] as const;
export type Status = (typeof STATUSES)[number];
export const LINKS = ['ready', 'verify', 'none', 'ineligible'] as const;
export type Link = (typeof LINKS)[number];

export type Filters = {
  search: string;
  /** YYYY-MM, or empty for every month. */
  month: string;
  marks: Marks;
  status: Status | '';
  link: Link | '';
  /** Classes on the overview with something to send, or something held back. */
  classes: 'waiting' | 'held' | '';
};

export const NO_FILTERS: Filters = {
  search: '',
  month: '',
  marks: 'all',
  status: '',
  link: '',
  classes: '',
};

export const isFiltered = (filters: Filters) =>
  (Object.keys(NO_FILTERS) as (keyof Filters)[]).some(
    (key) => filters[key] !== NO_FILTERS[key]
  );

export const groupOf = (item: Pick<ParentPortalPreviewItem, 'kind'>): Group =>
  item.kind === 'attempt' || item.kind === 'metric' ? 'mark' : item.kind;

export function statusOf(
  item: ClassItem
): Exclude<Status, 'approved' | 'pending'> {
  switch (item.release_state) {
    case 'unpublished':
      return 'waiting';
    case 'revoked':
      return 'withdrawn';
    case 'changed':
    case 'unavailable':
      return item.release_state;
    case 'published':
      if (item.shared_details === 'edited' && isSelectable(item)) {
        return 'changed';
      }
      return item.seen ? 'seen' : 'sent';
  }
}

export function linkOf(family: ClassFamily): Link {
  if (!family.linkId) return 'none';
  if (!family.eligible) return 'ineligible';
  return family.verificationId ? 'ready' : 'verify';
}

/** Lower case without accents, so "tran" finds "Trần" and "dang" "Đặng". */
export const plain = (text: string | null) =>
  (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/đ/gu, 'd');

export const familyMatches = (family: ClassFamily, search: string) => {
  const needle = plain(search.trim());
  return (
    plain(family.childName).includes(needle) ||
    plain(family.parentName).includes(needle)
  );
};

/** `approved` is about reports: every one that approval lets staff send. */
const statusMatches = (item: ClassItem, status: Filters['status']) =>
  status === 'approved'
    ? (item.kind === 'report' || item.kind === 'daily') &&
      item.release_state !== 'unavailable'
    : !status || statusOf(item) === status;

export function itemMatches(item: ClassItem, filters: Filters) {
  return (
    (!filters.month || item.month === filters.month) &&
    statusMatches(item, filters.status) &&
    (filters.marks === 'all' ||
      groupOf(item) !== 'mark' ||
      item.homework === (filters.marks === 'homework'))
  );
}

export const shownItems = (
  family: ClassFamily,
  filters: Filters,
  group?: Group
) =>
  family.items.filter(
    (item) => itemMatches(item, filters) && (!group || groupOf(item) === group)
  );

export const shownPending = (
  family: ClassFamily,
  filters: Filters,
  group?: Group
) =>
  filters.status && filters.status !== 'pending'
    ? []
    : family.pending.filter(
        (report) =>
          (!filters.month || report.month === filters.month) &&
          (!group || report.kind === group)
      );

/** The rows of a class: a status or month leaves out who has nothing in it. */
export const shownFamilies = (families: ClassFamily[], filters: Filters) =>
  families.filter(
    (family) =>
      familyMatches(family, filters.search) &&
      (!filters.link || linkOf(family) === filters.link) &&
      (!(filters.status || filters.month) ||
        shownItems(family, filters).length > 0 ||
        shownPending(family, filters).length > 0)
  );

/** What staff changed from the starting ticks, by `itemKey`. */
export type Ticks = ReadonlyMap<string, boolean>;

/** Bound to the digest, so a tick never carries over to another version. */
export const itemKey = (family: ClassFamily, item: ClassItem) =>
  [family.verificationId, item.kind, item.source_id, item.digest].join('/');

// New and edited items start ticked. A withdrawn one was taken back on
// purpose, missing details can be old, and a report from before sharing began
// was sent another way, so staff tick those themselves.
const startsTicked = (item: ClassItem) =>
  statusOf(item) === 'changed' || (statusOf(item) === 'waiting' && !item.older);

export const canSend = (family: ClassFamily, item: ClassItem) =>
  linkOf(family) === 'ready' && isSelectable(item);

export const isTicked = (family: ClassFamily, item: ClassItem, ticks: Ticks) =>
  canSend(family, item) &&
  (ticks.get(itemKey(family, item)) ?? startsTicked(item));

export type Choice = { family: ClassFamily; item: ClassItem };

/** The items in `families` staff could send under the filters. */
export const sendable = (
  families: ClassFamily[],
  filters: Filters,
  group?: Group
): Choice[] =>
  families.flatMap((family) =>
    shownItems(family, filters, group)
      .filter((item) => canSend(family, item))
      .map((item) => ({ family, item }))
  );

/** How many of these are still to be sent, not counting ones held on purpose. */
export const waitingCount = (picks: Choice[], ticks: Ticks) =>
  picks.filter(
    ({ family, item }) => startsTicked(item) || isTicked(family, item, ticks)
  ).length;

export function tickState(picks: Choice[], ticks: Ticks) {
  const on = picks.filter(({ family, item }) =>
    isTicked(family, item, ticks)
  ).length;
  return on === 0 ? false : on === picks.length ? true : 'indeterminate';
}

export function withTicks(ticks: Ticks, picks: Choice[], on: boolean): Ticks {
  const next = new Map(ticks);
  for (const { family, item } of picks) next.set(itemKey(family, item), on);
  return next;
}

export type Held = {
  family: ClassFamily;
  reason:
    | Exclude<Link, 'ready'>
    | BlockedReport['reason']
    | 'full'
    | 'unticked';
  /** How many items, or 0 when the whole family is held back. */
  count: number;
};

export type SendPlan = {
  families: { family: ClassFamily; items: ClassItem[] }[];
  counts: Record<Group, number>;
  total: number;
  /** Parent accounts, each once however many children they have. */
  parents: number;
  held: Held[];
};

const needsSlot = (item: ClassItem) =>
  item.release_state === 'unpublished' || item.release_state === 'revoked';

/**
 * Exactly what one press sends: the ticked items that are shown, once each
 * even when a student is in two of the classes. A family's lists hold a set
 * number of items, so the newest go first and the rest are named as held back.
 */
export function planSend(
  classes: ClassFamilies[],
  filters: Filters,
  ticks: Ticks
): SendPlan {
  const byFamily = new Map<
    string,
    { family: ClassFamily; items: Map<string, ClassItem>; limit: number }
  >();
  const held = new Map<string, Held>();
  const hold = (family: ClassFamily, reason: Held['reason'], count: number) => {
    const key = `${family.linkId ?? family.contactId}/${reason}`;
    const already = held.get(key)?.count ?? 0;
    held.set(key, { family, reason, count: already + count });
  };
  const seenReports = new Set<string>();
  const seenUnticked = new Set<string>();

  for (const { families, listLimit } of classes) {
    for (const family of shownFamilies(families, filters)) {
      const link = linkOf(family);
      if (link !== 'ready') hold(family, link, 0);
      for (const report of shownPending(family, filters)) {
        const key = `${family.linkId ?? family.contactId}/${report.id}`;
        if (seenReports.has(key)) continue;
        seenReports.add(key);
        hold(family, report.reason, 1);
      }
      for (const { item } of sendable([family], filters)) {
        const key = itemKey(family, item);
        if (isTicked(family, item, ticks)) {
          const id = family.verificationId as string;
          const entry = byFamily.get(id) ?? {
            family,
            items: new Map(),
            limit: listLimit,
          };
          entry.items.set(key, item);
          byFamily.set(id, entry);
        } else if (startsTicked(item) && !seenUnticked.has(key)) {
          seenUnticked.add(key);
          hold(family, 'unticked', 1);
        }
      }
    }
  }

  const counts = { report: 0, daily: 0, mark: 0, invoice: 0 };
  const parents = new Set<string>();
  const families: SendPlan['families'] = [];
  for (const { family, items, limit } of byFamily.values()) {
    const left = {
      learning: limit - (family.learningUsed ?? 0),
      invoices: limit - (family.invoicesUsed ?? 0),
    };
    const newest = [...items.values()].sort((a, b) =>
      (b.month ?? '').localeCompare(a.month ?? '')
    );
    const fits = newest.filter((item) => {
      // Daily reports have a list of their own, which shows the newest.
      if (!needsSlot(item) || item.kind === 'daily') return true;
      const list = groupOf(item) === 'invoice' ? 'invoices' : 'learning';
      left[list] -= 1;
      return left[list] >= 0;
    });
    if (fits.length < items.size) {
      hold(family, 'full', items.size - fits.length);
    }
    if (fits.length === 0) continue;
    for (const item of fits) counts[groupOf(item)] += 1;
    if (family.parentId) parents.add(family.parentId);
    families.push({ family, items: fits });
  }
  return {
    families,
    counts,
    total: families.reduce((sum, { items }) => sum + items.length, 0),
    parents: parents.size,
    held: [...held.values()],
  };
}

/** Months with anything in them, newest first. */
export const monthsOf = (families: ClassFamily[]) =>
  [
    ...new Set(
      families
        .flatMap((family) => [...family.items, ...family.pending])
        .flatMap(({ month }) => (month ? [month] : []))
    ),
  ]
    .sort()
    .reverse();

export function byMonth<T extends { month: string | null }>(values: T[]) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const month = value.month ?? '';
    groups.set(month, [...(groups.get(month) ?? []), value]);
  }
  return [...groups].sort(([a], [b]) => b.localeCompare(a));
}

/** One test, mark, report or month of invoices across the whole class. */
export type SharedItem = {
  key: string;
  title: string | null;
  month: string | null;
  day: string | null;
  homework: boolean;
  group: Group;
  picks: Choice[];
};

export function sharedItems(
  families: ClassFamily[],
  filters: Filters,
  group: Group
) {
  const found = new Map<string, SharedItem>();
  for (const family of families) {
    for (const item of shownItems(family, filters, group)) {
      // A gradebook mark is one column and a daily report one class post; tests
      // and monthly reports share their title.
      const key =
        item.kind === 'metric' || item.kind === 'daily'
          ? item.source_id
          : [item.kind, item.title, item.month].join('/');
      const entry = found.get(key) ?? {
        key,
        title: item.title,
        month: item.month,
        day: item.day,
        homework: item.homework,
        group,
        picks: [],
      };
      // Students are marked on different days; the newest month places the row.
      if ((item.month ?? '') > (entry.month ?? '')) entry.month = item.month;
      entry.picks.push({ family, item });
      found.set(key, entry);
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      (b.day ?? '').localeCompare(a.day ?? '') ||
      (a.title ?? '').localeCompare(b.title ?? '')
  );
}
