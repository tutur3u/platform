import type {
  DeploymentTimelinePage,
  TimelineAppStatus,
  TimelineLane,
  TimelineLaneDeploy,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  canAutoLoad,
  EMPTY_TIMELINE_FILTERS,
  laneAttention,
  sortLanes,
  stageIndex,
  TIMELINE_IDLE_POLL_MS,
  TIMELINE_LIVE_POLL_MS,
  timelineRefetchInterval,
  timelineView,
} from './timeline-model';

const status = (state: TimelineAppStatus['state']): TimelineAppStatus => ({
  app: 'calendar',
  family: null,
  state,
  stage: null,
  deploymentId: `d-${state}`,
  source: 'coordinator',
  triggeredAt: null,
  startedAt: null,
  finishedAt: null,
  liveAt: null,
  reason: null,
  blockedBy: [],
  logsUrl: null,
});

const deploy = (state: TimelineAppStatus['state']): TimelineLaneDeploy => ({
  sha: 'a'.repeat(40),
  message: null,
  author: null,
  status: status(state),
});

const lane = (
  app: string,
  patch: Partial<TimelineLane> = {}
): TimelineLane => ({
  app,
  families: [],
  live: deploy('live'),
  inFlight: null,
  waiting: null,
  failed: null,
  medianDayMs: null,
  medianWeekMs: null,
  ...patch,
});

const page = (patch: Partial<DeploymentTimelinePage> = {}) =>
  ({
    generatedAt: '2026-12-17T00:00:00.000Z',
    sources: {},
    sourceErrors: [],
    summary: {
      deploysDay: 0,
      inFlight: 0,
      failuresDay: 0,
      failedApps: [],
      medianDayMs: null,
      medianWeekMs: null,
    },
    lanes: [],
    groups: [],
    matched: 1,
    nextCursor: null,
    retainedFrom: null,
    ...patch,
  }) as DeploymentTimelinePage;

const query = (
  pages: DeploymentTimelinePage[] | undefined,
  isError = false
) => ({
  data: pages ? { pages } : undefined,
  isPending: !pages && !isError,
  isError,
  isFetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  hasNextPage: false,
});

describe('timeline lanes', () => {
  it('orders failed, waiting, in flight, then idle lanes', () => {
    const lanes = [
      lane('web'),
      lane('meet', { inFlight: deploy('building') }),
      lane('mail', { waiting: deploy('waiting') }),
      lane('calendar', { failed: deploy('failed') }),
    ];
    expect(sortLanes(lanes).map((entry) => entry.app)).toEqual([
      'calendar',
      'mail',
      'meet',
      'web',
    ]);
  });

  it('lets a retry newer than a failure lead the lane', () => {
    expect(
      laneAttention(
        lane('calendar', {
          failed: deploy('failed'),
          inFlight: deploy('building'),
        })
      )
    ).toBe('in_flight');
  });

  it('places stages on the five-step stepper', () => {
    expect(stageIndex(null)).toBe(-1);
    expect(stageIndex('queued')).toBe(0);
    expect(stageIndex('live')).toBe(4);
  });
});

describe('timeline polling', () => {
  it('polls every 5 s while a lane builds or waits, else every minute', () => {
    expect(timelineRefetchInterval(undefined)).toBe(TIMELINE_IDLE_POLL_MS);
    expect(timelineRefetchInterval(page({ lanes: [lane('web')] }))).toBe(
      TIMELINE_IDLE_POLL_MS
    );
    expect(
      timelineRefetchInterval(
        page({ lanes: [lane('web', { waiting: deploy('waiting') })] })
      )
    ).toBe(TIMELINE_LIVE_POLL_MS);
    expect(
      timelineRefetchInterval(
        page({ summary: { ...page().summary, inFlight: 1 } })
      )
    ).toBe(TIMELINE_LIVE_POLL_MS);
  });
});

describe('timeline view', () => {
  it('loads, then fails without data', () => {
    expect(timelineView(query(undefined), EMPTY_TIMELINE_FILTERS).kind).toBe(
      'loading'
    );
    expect(
      timelineView(query(undefined, true), EMPTY_TIMELINE_FILTERS).kind
    ).toBe('error');
  });

  it('tells an empty history from a filter with no match', () => {
    const none = [page({ matched: 0 })];
    expect(timelineView(query(none), EMPTY_TIMELINE_FILTERS).kind).toBe(
      'empty'
    );
    expect(
      timelineView(query(none), { ...EMPTY_TIMELINE_FILTERS, q: 'fix' }).kind
    ).toBe('no_match');
  });

  it('keeps the loaded pages when a refetch fails', () => {
    const view = timelineView(
      { ...query([page()]), isError: true },
      EMPTY_TIMELINE_FILTERS
    );
    expect(view.kind).toBe('ready');
  });
});

describe('older hours', () => {
  const more = {
    ...query([page({ nextCursor: 'hour:1' })]),
    hasNextPage: true,
  };

  it('loads by itself only while nothing runs and nothing failed', () => {
    expect(canAutoLoad(timelineView(more, EMPTY_TIMELINE_FILTERS))).toBe(true);
    expect(
      canAutoLoad(
        timelineView(
          { ...more, isFetchingNextPage: true },
          EMPTY_TIMELINE_FILTERS
        )
      )
    ).toBe(false);
    expect(
      canAutoLoad(
        timelineView({ ...more, hasNextPage: false }, EMPTY_TIMELINE_FILTERS)
      )
    ).toBe(false);
  });

  it('leaves a failed read for the viewer to retry, so it cannot loop', () => {
    const view = timelineView(
      { ...more, isFetchNextPageError: true, isError: true },
      EMPTY_TIMELINE_FILTERS
    );
    expect(view).toMatchObject({ kind: 'ready', loadMoreFailed: true });
    expect(canAutoLoad(view)).toBe(false);
  });
});

it('returns to the newest feed page after a timeline filter change', async () => {
  const { timelineFilterUpdate } = await import('./timeline-model');
  const old = { cursor: 'older-page', limit: '25', q: 'new', app: null };
  const next = { ...old, ...timelineFilterUpdate({ app: 'admin' }) };
  expect(next).toEqual({ cursor: null, limit: '25', q: 'new', app: 'admin' });
  expect(timelineFilterUpdate(EMPTY_TIMELINE_FILTERS)).toMatchObject({
    cursor: null,
    q: null,
    app: null,
    author: null,
    status: null,
  });
});
