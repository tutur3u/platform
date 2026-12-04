import { documentSource } from './display';
import { calendarDay } from './relative-time';

/** The fields list views read; Web's document summaries carry them all. */
export type DocsListItem = {
  id: string;
  created_at: string;
  updated_at?: string | null;
  owner?: { user_id: string; full_name: string | null } | null;
  owner_is_viewer?: boolean;
  source?: 'meeting' | null;
};

export const DOCS_FILTERS = ['all', 'mine', 'shared', 'meetings'] as const;
export const DOCS_SORTS = ['edited', 'created', 'name'] as const;
export const DOCS_VIEWS = ['list', 'grid'] as const;

export type DocsFilter = (typeof DOCS_FILTERS)[number];
export type DocsSort = (typeof DOCS_SORTS)[number];
export type DocsView = (typeof DOCS_VIEWS)[number];

export type DocsListParams = {
  filter: DocsFilter;
  sort: DocsSort;
  view: DocsView;
};

function pick<T extends string>(
  values: readonly T[],
  raw: string | null | undefined,
  fallback: T
): T {
  return values.find((value) => value === raw) ?? fallback;
}

/** Reads list options from the URL; unknown values fall back to defaults. */
export function parseDocsListParams(params: {
  get(name: string): string | null;
}): DocsListParams {
  return {
    filter: pick(DOCS_FILTERS, params.get('filter'), 'all'),
    sort: pick(DOCS_SORTS, params.get('sort'), 'edited'),
    view: pick(DOCS_VIEWS, params.get('view'), 'list'),
  };
}

export function editedAt(doc: Pick<DocsListItem, 'updated_at' | 'created_at'>) {
  return doc.updated_at ?? doc.created_at;
}

/**
 * Narrows the docs Web already returned to this viewer. It never widens a
 * query: "shared" means readable docs another member owns.
 */
export function filterDocs<T extends DocsListItem>(
  docs: T[],
  filter: DocsFilter
): T[] {
  switch (filter) {
    case 'all':
      return docs;
    case 'mine':
      return docs.filter((doc) => doc.owner_is_viewer === true);
    case 'shared':
      return docs.filter((doc) => doc.owner != null && !doc.owner_is_viewer);
    case 'meetings':
      return docs.filter((doc) => documentSource(doc) === 'meeting');
    default: {
      const unreachable: never = filter;
      return unreachable;
    }
  }
}

export function sortDocs<T extends DocsListItem>(
  docs: T[],
  sort: DocsSort,
  titleOf: (doc: T) => string,
  locale: string
): T[] {
  const copy = [...docs];
  if (sort === 'name') {
    const collator = new Intl.Collator(locale, { sensitivity: 'base' });
    return copy.sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
  }
  const time = sort === 'created' ? (d: T) => d.created_at : editedAt;
  return copy.sort((a, b) => Date.parse(time(b)) - Date.parse(time(a)));
}

export type DocsGroupKey = 'today' | 'yesterday' | 'week' | 'earlier';

/**
 * Buckets docs by the calendar day of their sort time relative to `now` in
 * `timeZone` (the runtime's zone when omitted). Name order has one unlabeled
 * group.
 */
export function groupDocs<T extends DocsListItem>(
  docs: T[],
  sort: DocsSort,
  now: Date | number,
  timeZone?: string
): { key: DocsGroupKey | null; docs: T[] }[] {
  if (sort === 'name' || docs.length === 0) return [{ key: null, docs }];
  const today = calendarDay(new Date(now).getTime(), timeZone);
  const keyOf = (at: number): DocsGroupKey => {
    const daysAgo = today - calendarDay(at, timeZone);
    if (daysAgo <= 0) return 'today';
    if (daysAgo === 1) return 'yesterday';
    if (daysAgo <= 6) return 'week';
    return 'earlier';
  };
  const order: DocsGroupKey[] = ['today', 'yesterday', 'week', 'earlier'];
  const groups = new Map<DocsGroupKey, T[]>();
  for (const doc of docs) {
    const at = Date.parse(sort === 'created' ? doc.created_at : editedAt(doc));
    const key = Number.isNaN(at) ? 'earlier' : keyOf(at);
    groups.set(key, [...(groups.get(key) ?? []), doc]);
  }
  return order
    .map((key) => ({ key, docs: groups.get(key) ?? [] }))
    .filter((group) => group.docs.length > 0);
}
