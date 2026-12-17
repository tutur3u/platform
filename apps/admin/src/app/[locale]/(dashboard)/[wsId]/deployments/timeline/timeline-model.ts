import type {
  DeploymentTimelinePage,
  TimelineAppState,
  TimelineLane,
  TimelineStage,
  TimelineStatusFilter,
} from '@tuturuuu/internal-api/infrastructure';
import { TIMELINE_STAGES } from '@tuturuuu/internal-api/infrastructure';

export const TIMELINE_LIVE_POLL_MS = 5_000;
export const TIMELINE_IDLE_POLL_MS = 60_000;
export const TIMELINE_PAGE_SIZE = 8;

export interface TimelineFilters {
  q: string;
  app: string | null;
  status: TimelineStatusFilter[];
  author: string | null;
}

export const EMPTY_TIMELINE_FILTERS: TimelineFilters = {
  q: '',
  app: null,
  status: [],
  author: null,
};

// The two views share filters but only the feed persists its page in the URL.
export const timelineFilterUpdate = (patch: Partial<TimelineFilters>) => ({
  cursor: null,
  ...('q' in patch ? { q: patch.q || null } : {}),
  ...('app' in patch ? { app: patch.app ?? null } : {}),
  ...('author' in patch ? { author: patch.author ?? null } : {}),
  ...('status' in patch
    ? { status: patch.status?.length ? patch.status : null }
    : {}),
});

export const hasTimelineFilters = (filters: TimelineFilters) =>
  filters.q.trim() !== '' ||
  filters.app !== null ||
  filters.status.length > 0 ||
  filters.author !== null;

/** Poll every 5 s while any lane builds, promotes or waits; else every 60 s. */
export function timelineRefetchInterval(
  page: DeploymentTimelinePage | undefined
) {
  if (!page) return TIMELINE_IDLE_POLL_MS;
  const busy =
    page.summary.inFlight > 0 ||
    page.lanes.some((lane) => lane.inFlight !== null || lane.waiting !== null);
  return busy ? TIMELINE_LIVE_POLL_MS : TIMELINE_IDLE_POLL_MS;
}

export type LaneAttention = 'failed' | 'waiting' | 'in_flight' | 'idle';

export function laneAttention(lane: TimelineLane): LaneAttention {
  // A retry newer than the failure takes precedence; the row still notes it.
  if (lane.inFlight) return 'in_flight';
  if (lane.failed) return 'failed';
  if (lane.waiting) return 'waiting';
  return 'idle';
}

const ATTENTION_RANK: Record<LaneAttention, number> = {
  failed: 0,
  waiting: 1,
  in_flight: 2,
  idle: 3,
};

/** Failed, waiting, in flight, then idle; ties by app id. */
export function sortLanes(lanes: readonly TimelineLane[]) {
  return [...lanes].sort((a, b) => {
    const rank =
      ATTENTION_RANK[laneAttention(a)] - ATTENTION_RANK[laneAttention(b)];
    return rank || a.app.localeCompare(b.app);
  });
}

export const isIdleLane = (lane: TimelineLane) =>
  laneAttention(lane) === 'idle';

/** Zero-based position of a stage on the five-step stepper. */
export const stageIndex = (stage: TimelineStage | null) =>
  stage === null ? -1 : TIMELINE_STAGES.indexOf(stage);

export type StateTone = 'success' | 'info' | 'warning' | 'danger' | 'muted';

export const STATE_TONE: Record<TimelineAppState, StateTone> = {
  live: 'success',
  deployed: 'muted',
  promoting: 'info',
  building: 'info',
  queued: 'muted',
  waiting: 'warning',
  failed: 'danger',
  skipped: 'muted',
};

interface TimelineQueryLike {
  data?: { pages: DeploymentTimelinePage[] } | undefined;
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}

export type TimelineView =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'empty'; head: DeploymentTimelinePage }
  | { kind: 'no_match'; head: DeploymentTimelinePage }
  | {
      kind: 'ready';
      head: DeploymentTimelinePage;
      pages: DeploymentTimelinePage[];
      loadingMore: boolean;
      hasMore: boolean;
      /** The last older-hours read failed; only the viewer retries it. */
      loadMoreFailed: boolean;
      refreshing: boolean;
    };

/**
 * Whether the scroll sentinel may fetch older hours by itself: never while a
 * read runs, and never again after one fails, so a failing page cannot loop.
 */
export const canAutoLoad = (view: TimelineView) =>
  view.kind === 'ready' &&
  view.hasMore &&
  !view.loadingMore &&
  !view.loadMoreFailed;

/** One state per render: the first page carries lanes and the summary. */
export function timelineView(
  query: TimelineQueryLike,
  filters: TimelineFilters
): TimelineView {
  const pages = query.data?.pages ?? [];
  const head = pages[0];
  if (!head) return query.isError ? { kind: 'error' } : { kind: 'loading' };
  if (head.matched === 0) {
    return hasTimelineFilters(filters)
      ? { kind: 'no_match', head }
      : { kind: 'empty', head };
  }
  return {
    kind: 'ready',
    head,
    pages,
    loadingMore: query.isFetchingNextPage,
    hasMore: query.hasNextPage,
    loadMoreFailed: query.isFetchNextPageError,
    refreshing: query.isFetching && !query.isFetchingNextPage,
  };
}
