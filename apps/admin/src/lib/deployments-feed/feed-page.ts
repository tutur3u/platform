import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import {
  FEED_RANGES,
  feedFacets,
  filterRows,
  hasActiveDeployments,
  isEnvironment,
  isStatus,
} from './feed-filters';
import { statusRank } from './model';

const key = (row: DeploymentRow) =>
  [row.createdAt, statusRank[row.status], row.id] as const;
function cursorOf(raw: string | null) {
  if (!raw || raw.length > 1024) return null;
  try {
    const value: unknown = JSON.parse(decodeURIComponent(atob(raw)));
    if (
      Array.isArray(value) &&
      value.length === 3 &&
      Number.isSafeInteger(value[0]) &&
      Number.isSafeInteger(value[1]) &&
      typeof value[2] === 'string'
    )
      return { at: Number(value[0]), rank: Number(value[1]), id: value[2] };
  } catch {
    return null;
  }
  return null;
}

/** Use the same total order as mergeFeedRows, even if the anchor was evicted. */
export function feedPage(
  feed: DeploymentFeed,
  params: URLSearchParams,
  now: number
) {
  const text = (name: string) => params.get(name)?.trim().slice(0, 200) || null;
  const env = text('env');
  const limit = Number(params.get('limit'));
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(100, limit) : 50;
  const matched = filterRows(
    feed.rows,
    {
      app: text('app'),
      author: text('author'),
      q: text('q') ?? '',
      statuses: (text('status') ?? '').split(',').filter(isStatus),
      environment: isEnvironment(env) ? env : null,
      range: FEED_RANGES.find((range) => range === text('range')) ?? 'all',
    },
    now
  );
  const cursor = cursorOf(params.get('cursor'));
  const remaining = cursor
    ? matched.filter((row) => {
        const [at, rank, id] = key(row);
        return (
          at < cursor.at ||
          (at === cursor.at &&
            (rank > cursor.rank ||
              (rank === cursor.rank && id.localeCompare(cursor.id) > 0)))
        );
      })
    : matched;

  // An old deep link can outlive every row on its page.
  const offset = remaining.length ? matched.length - remaining.length : 0;
  const previousAnchor = matched[offset - size - 1];
  const rows = matched.slice(offset, offset + size);
  const last = rows.at(-1);
  return {
    ...feed,
    rows,
    total: feed.rows.length,
    hasActiveDeployments: hasActiveDeployments(feed.rows, now),
    matched: matched.length,
    offset,
    previousCursor: previousAnchor
      ? btoa(encodeURIComponent(JSON.stringify(key(previousAnchor))))
      : null,
    facets: feedFacets(feed.rows),
    nextCursor:
      last && offset + rows.length < matched.length
        ? btoa(encodeURIComponent(JSON.stringify(key(last))))
        : null,
  };
}
