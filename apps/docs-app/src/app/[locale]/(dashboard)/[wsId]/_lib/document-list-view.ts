import { documentSource } from './document-display';
import type { DocsListItem } from './queries';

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
export function filterDocs(docs: DocsListItem[], filter: DocsFilter) {
  switch (filter) {
    case 'all':
      return docs;
    case 'mine':
      return docs.filter((doc) => doc.owner_is_viewer === true);
    case 'shared':
      return docs.filter((doc) => doc.owner != null && !doc.owner_is_viewer);
    case 'meetings':
      return docs.filter((doc) => documentSource(doc.name) === 'meeting');
    default: {
      const unreachable: never = filter;
      return unreachable;
    }
  }
}

export function sortDocs(
  docs: DocsListItem[],
  sort: DocsSort,
  titleOf: (doc: DocsListItem) => string,
  locale: string
) {
  const copy = [...docs];
  if (sort === 'name') {
    const collator = new Intl.Collator(locale, { sensitivity: 'base' });
    return copy.sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
  }
  const time =
    sort === 'created' ? (d: DocsListItem) => d.created_at : editedAt;
  return copy.sort((a, b) => Date.parse(time(b)) - Date.parse(time(a)));
}

export type DocsGroupKey = 'today' | 'yesterday' | 'week' | 'earlier';

/**
 * Buckets docs by their sort time relative to `now` in local time. Name
 * order has one unlabeled group.
 */
export function groupDocs(
  docs: DocsListItem[],
  sort: DocsSort,
  now: Date
): { key: DocsGroupKey | null; docs: DocsListItem[] }[] {
  if (sort === 'name' || docs.length === 0) return [{ key: null, docs }];
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const bounds: [DocsGroupKey, number][] = [
    ['today', startOfToday.getTime()],
    ['yesterday', startOfToday.getTime() - day],
    ['week', startOfToday.getTime() - 6 * day],
    ['earlier', Number.NEGATIVE_INFINITY],
  ];
  const groups = new Map<DocsGroupKey, DocsListItem[]>();
  for (const doc of docs) {
    const at = Date.parse(sort === 'created' ? doc.created_at : editedAt(doc));
    const key = bounds.find(([, start]) => at >= start)?.[0] ?? 'earlier';
    groups.set(key, [...(groups.get(key) ?? []), doc]);
  }
  return bounds
    .map(([key]) => ({ key, docs: groups.get(key) ?? [] }))
    .filter((group) => group.docs.length > 0);
}
