import {
  DEPLOYMENT_ROW_ENVIRONMENTS,
  DEPLOYMENT_ROW_STATUSES,
  type DeploymentFeed,
  type DeploymentRow,
  type DeploymentRowEnvironment,
  type DeploymentRowStatus,
} from '@tuturuuu/internal-api/infrastructure';

export const FEED_RANGES = ['24h', '7d', '30d', 'all'] as const;
export type FeedRange = (typeof FEED_RANGES)[number];

const RANGE_MS: Record<Exclude<FeedRange, 'all'>, number> = {
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

export interface FeedFilters {
  q: string;
  app: string | null;
  environment: DeploymentRowEnvironment | null;
  statuses: DeploymentRowStatus[];
  author: string | null;
  range: FeedRange;
}

export const EMPTY_FILTERS: FeedFilters = {
  q: '',
  app: null,
  environment: null,
  statuses: [],
  author: null,
  range: 'all',
};

export const isEnvironment = (
  value: string | null
): value is DeploymentRowEnvironment =>
  (DEPLOYMENT_ROW_ENVIRONMENTS as readonly (string | null)[]).includes(value);

export const isStatus = (value: string): value is DeploymentRowStatus =>
  (DEPLOYMENT_ROW_STATUSES as readonly string[]).includes(value);

/** Filters other than the project switcher, counted for the clear action. */
export function activeFilterCount(filters: FeedFilters) {
  return (
    (filters.q.trim() ? 1 : 0) +
    (filters.environment ? 1 : 0) +
    (filters.statuses.length > 0 ? 1 : 0) +
    (filters.author ? 1 : 0) +
    (filters.range !== 'all' ? 1 : 0)
  );
}

function matchesQuery(row: DeploymentRow, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    row.app,
    row.commitMessage,
    row.sha,
    row.branch,
    row.versionId,
    row.author?.login,
    row.runId === null ? null : String(row.runId),
    row.receipts.cloudflareScript,
    row.receipts.workflow,
  ].some((value) => value?.toLowerCase().includes(needle));
}

export function filterRows(
  rows: readonly DeploymentRow[],
  filters: FeedFilters,
  now: number
): DeploymentRow[] {
  const since = filters.range === 'all' ? null : now - RANGE_MS[filters.range];
  return rows.filter(
    (row) =>
      (!filters.app || row.app === filters.app) &&
      (!filters.environment || row.environment === filters.environment) &&
      (filters.statuses.length === 0 ||
        filters.statuses.includes(row.status)) &&
      (!filters.author || row.author?.login === filters.author) &&
      (since === null || row.createdAt >= since) &&
      matchesQuery(row, filters.q)
  );
}

export function feedFacets(rows: readonly DeploymentRow[]) {
  const sortedUnique = (values: (string | null | undefined)[]) =>
    [...new Set(values.filter((value): value is string => !!value))].sort(
      (a, b) => a.localeCompare(b)
    );
  return {
    apps: sortedUnique(rows.map((row) => row.app)),
    authors: sortedUnique(rows.map((row) => row.author?.login)),
  };
}

// One state per mutually exclusive view of the feed query. A refetch that
// keeps the last data is `ready` with `refreshing`, never a second loading.
export type FeedView =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'empty'; feed: DeploymentFeed; refreshing: boolean }
  | {
      kind: 'ready';
      feed: DeploymentFeed;
      rows: DeploymentRow[];
      refreshing: boolean;
    }
  | { kind: 'no_match'; feed: DeploymentFeed; refreshing: boolean };

export function feedView(
  query: {
    data: DeploymentFeed | undefined;
    error: unknown;
    isPending: boolean;
    isFetching: boolean;
  },
  filters: FeedFilters,
  now: number
): FeedView {
  if (query.data) {
    const refreshing = query.isFetching;
    if (query.data.rows.length === 0)
      return { kind: 'empty', feed: query.data, refreshing };
    const rows = filterRows(query.data.rows, filters, now);
    return rows.length === 0
      ? { kind: 'no_match', feed: query.data, refreshing }
      : { kind: 'ready', feed: query.data, rows, refreshing };
  }
  if (query.isPending && !query.error) return { kind: 'loading' };
  return { kind: 'error' };
}

export type StatusTone = 'success' | 'danger' | 'building' | 'info' | 'muted';

export function statusTone(status: DeploymentRowStatus): StatusTone {
  switch (status) {
    case 'ready':
      return 'success';
    case 'error':
      return 'danger';
    case 'building':
    case 'queued':
      return 'building';
    case 'rolled_back':
    case 'staged':
      return 'info';
    case 'canceled':
    case 'superseded':
    case 'unknown':
      return 'muted';
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

/** `1m 05s`, `42s`; null when unknown. */
export function formatDuration(ms: number | null) {
  if (ms === null || ms < 0) return null;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export const shortSha = (sha: string | null) => sha?.slice(0, 7) ?? null;

/** Rows newer than this that are not confirmed live are still settling. */
export const SETTLING_MS = 30 * 60_000;
export const LIVE_POLL_MS = 5_000;
export const IDLE_POLL_MS = 30_000;
/** A snapshot older than three missed polls at the active rate is stale. */
export const staleAfterMs = (polling: boolean) =>
  3 * (polling ? LIVE_POLL_MS : IDLE_POLL_MS);

/** Queued or building: shows a live counter from its trigger. */
export const isInFlight = (row: DeploymentRow) =>
  row.status === 'queued' || row.status === 'building';

/** Deployed but not yet read back serving 100% of traffic. */
export const isSettling = (row: DeploymentRow, now: number) =>
  ((row.status === 'ready' && row.confirmedLiveAt === null) ||
    row.status === 'staged') &&
  now - row.createdAt <= SETTLING_MS;

/** Poll fast while anything is in flight or settling, slowly otherwise. */
export function feedRefetchInterval(
  feed: DeploymentFeed | undefined,
  now: number
) {
  if (!feed) return IDLE_POLL_MS;
  return feed.rows.some((row) => isInFlight(row) || isSettling(row, now))
    ? LIVE_POLL_MS
    : IDLE_POLL_MS;
}
