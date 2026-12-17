import type {
  DeploymentFeed,
  DeploymentRow,
  DeploymentRowStatus,
} from '@tuturuuu/internal-api/infrastructure';
import {
  type FeedFilters,
  filterRows,
} from '@/lib/deployments-feed/feed-filters';
export * from '@/lib/deployments-feed/feed-filters';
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
    if ((query.data.total ?? query.data.rows.length) === 0)
      return { kind: 'empty', feed: query.data, refreshing };
    const rows =
      query.data.total === undefined
        ? filterRows(query.data.rows, filters, now)
        : query.data.rows;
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
