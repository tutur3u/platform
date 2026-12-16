/**
 * The deployments timeline, built from one feed snapshot: production commits
 * grouped by hour and paged by an opaque cursor, each lane's live, in-flight,
 * waiting and failed deployment, and trigger-to-live medians. Pure and
 * framework-free; filters apply on the server so paging stays honest.
 */
import {
  type DeploymentFeed,
  type DeploymentRow,
  type DeploymentTimelinePage,
  type DeploymentTimelineQuery,
  TIMELINE_STATUS_FILTERS,
  type TimelineAppState,
  type TimelineAppStatus,
  type TimelineCommit,
  type TimelineGroup,
  type TimelineLane,
  type TimelineLaneDeploy,
  type TimelineStatusFilter,
  type TimelineSummary,
} from '@tuturuuu/internal-api/infrastructure';
import {
  appStatus,
  furthest,
  IN_FLIGHT_STATES,
  laneOf,
  median,
  SEVERITY,
  worst,
} from './timeline-status';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
export const TIMELINE_PAGE_DEFAULT = 8;
export const TIMELINE_PAGE_MAX = 24;
const CURSOR = /^hour:(\d{1,9})$/;
const MAX_QUERY = 120;

const FILTER_STATES: Record<TimelineStatusFilter, TimelineAppState[]> = {
  live: ['live', 'deployed'],
  in_flight: ['building', 'promoting'],
  queued: ['queued'],
  waiting: ['waiting'],
  failed: ['failed'],
};

/** Production rows that name a commit, as the timeline sees them. */
const timelineRows = (feed: DeploymentFeed) =>
  feed.rows.filter((row) => row.environment === 'production');

const startedAt = (row: DeploymentRow) => row.triggeredAt ?? row.createdAt;

/** Every production commit in the feed, newest first. */
export function timelineCommits(feed: DeploymentFeed): TimelineCommit[] {
  type CommitRows = {
    rows: DeploymentRow[];
    apps: Map<string, TimelineAppStatus>;
  };
  const bySha = new Map<string, CommitRows>();
  for (const row of timelineRows(feed)) {
    if (!row.sha) continue;
    const entry: CommitRows = bySha.get(row.sha) ?? {
      rows: [],
      apps: new Map(),
    };
    entry.rows.push(row);
    // Retries of a commit on one Worker keep the furthest attempt.
    const status = appStatus(row);
    const key = `${status.app}:${status.family ?? ''}`;
    const seen = entry.apps.get(key);
    entry.apps.set(key, seen ? furthest(seen, status) : status);
    bySha.set(row.sha, entry);
  }
  const commits: TimelineCommit[] = [];
  for (const [sha, { rows, apps }] of bySha) {
    // A rolled-up lane shows its worst family.
    const lanes = new Map<string, TimelineAppStatus>();
    for (const status of apps.values()) {
      const seen = lanes.get(status.app);
      lanes.set(status.app, seen ? worst(seen, status) : status);
    }
    const all = [...lanes.values()];
    const active = all.filter((status) => status.state !== 'skipped');
    // Skipped apps are noise beside real outcomes, but a commit every app
    // skipped still says so.
    const statuses = (active.length > 0 ? active : all).sort(
      (a, b) =>
        SEVERITY[b.state] - SEVERITY[a.state] || a.app.localeCompare(b.app)
    );
    const described = rows.find((row) => row.commitMessage) ?? rows[0];
    const allLive = statuses.every((status) => status.liveAt !== null);
    const spans = statuses.flatMap((status) =>
      status.liveAt !== null && status.triggeredAt !== null
        ? [status.liveAt - status.triggeredAt]
        : []
    );
    commits.push({
      sha,
      message: described?.commitMessage ?? null,
      author: rows.find((row) => row.author)?.author ?? null,
      firstSeenAt: Math.min(...rows.map(startedAt)),
      apps: statuses,
      triggerToLiveMs:
        allLive && spans.length > 0 ? Math.max(0, ...spans) : null,
    });
  }
  return commits.sort(
    (a, b) => b.firstSeenAt - a.firstSeenAt || a.sha.localeCompare(b.sha)
  );
}

function matches(
  commit: TimelineCommit,
  query: DeploymentTimelineQuery
): boolean {
  if (query.app && !commit.apps.some((status) => status.app === query.app))
    return false;
  if (query.author && commit.author?.login !== query.author) return false;
  if (query.status?.length) {
    const states = new Set(
      query.status.flatMap((filter) => FILTER_STATES[filter])
    );
    if (!commit.apps.some((status) => states.has(status.state))) return false;
  }
  const q = query.q?.trim().toLowerCase();
  if (q) {
    const hit =
      commit.sha.startsWith(q) ||
      commit.message?.toLowerCase().includes(q) ||
      commit.author?.login.toLowerCase().includes(q);
    if (!hit) return false;
  }
  return true;
}

/** Hour groups, newest first. The group id is the paging cursor. */
export function hourGroups(commits: readonly TimelineCommit[]) {
  const groups = new Map<number, TimelineCommit[]>();
  for (const commit of commits) {
    const hour = Math.floor(commit.firstSeenAt / HOUR_MS);
    groups.set(hour, [...(groups.get(hour) ?? []), commit]);
  }
  return [...groups]
    .sort(([a], [b]) => b - a)
    .map(([hour, list]): TimelineGroup => ({
      id: `hour:${hour}`,
      kind: 'hour',
      at: hour * HOUR_MS,
      commits: list,
    }));
}

const deploy = (row: DeploymentRow): TimelineLaneDeploy => ({
  sha: row.sha,
  message: row.commitMessage,
  author: row.author,
  status: appStatus(row),
});

interface FamilyState {
  live: DeploymentRow | null;
  inFlight: DeploymentRow | null;
  waiting: DeploymentRow | null;
  failed: DeploymentRow | null;
}

/** One Worker's rows, newest first: what serves and what came after it. */
function familyState(rows: readonly DeploymentRow[]): FamilyState {
  const live =
    rows.find((row) => row.current && row.status === 'ready') ??
    rows.find((row) => row.status === 'ready') ??
    null;
  const newer = live
    ? rows.filter((row) => row.createdAt > live.createdAt)
    : rows;
  return {
    live,
    inFlight:
      newer.find((row) => IN_FLIGHT_STATES.has(appStatus(row).state)) ?? null,
    waiting: newer.find((row) => appStatus(row).state === 'waiting') ?? null,
    failed: newer.find((row) => row.status === 'error') ?? null,
  };
}

/** What each production lane serves, builds, waits on and failed, now. */
export function timelineLanes(
  feed: DeploymentFeed,
  now: number
): TimelineLane[] {
  const byLane = new Map<string, DeploymentRow[]>();
  for (const row of timelineRows(feed)) {
    if (row.kind === 'run' && row.source === 'github' && !row.sha) continue;
    const lane = laneOf(row.app).app;
    byLane.set(lane, [...(byLane.get(lane) ?? []), row]);
  }
  const lanes: TimelineLane[] = [];
  for (const [app, rows] of byLane) {
    rows.sort((a, b) => b.createdAt - a.createdAt);
    // Each Web family deploys on its own Worker, so one family's newer live
    // deploy never hides another family's build, wait or failure.
    const byFamily = new Map<string, DeploymentRow[]>();
    for (const row of rows) {
      const family = laneOf(row.app).family ?? '';
      byFamily.set(family, [...(byFamily.get(family) ?? []), row]);
    }
    const families = [...byFamily.values()].map(familyState);
    const newest = (pick: (state: FamilyState) => DeploymentRow | null) =>
      families
        .map(pick)
        .filter((row): row is DeploymentRow => row !== null)
        .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    const live = newest((state) => state.live);
    const inFlight = newest((state) => state.inFlight);
    const waiting = newest((state) => state.waiting);
    const failed = newest((state) => state.failed);
    const spans = (window: number) =>
      rows.flatMap((row) =>
        row.confirmedLiveAt !== null &&
        row.triggeredAt !== null &&
        now - row.confirmedLiveAt <= window
          ? [Math.max(0, row.confirmedLiveAt - row.triggeredAt)]
          : []
      );
    lanes.push({
      app,
      families: [
        ...new Set(
          rows.flatMap((row) => {
            const family = laneOf(row.app).family;
            return family ? [family] : [];
          })
        ),
      ].sort(),
      live: live ? deploy(live) : null,
      inFlight: inFlight ? deploy(inFlight) : null,
      waiting: waiting ? deploy(waiting) : null,
      failed: failed ? deploy(failed) : null,
      medianDayMs: median(spans(DAY_MS)),
      medianWeekMs: median(spans(WEEK_MS)),
    });
  }
  const rank = (lane: TimelineLane) =>
    lane.failed ? 0 : lane.waiting ? 1 : lane.inFlight ? 2 : 3;
  return lanes.sort((a, b) => rank(a) - rank(b) || a.app.localeCompare(b.app));
}

export function timelineSummary(
  feed: DeploymentFeed,
  lanes: readonly TimelineLane[],
  now: number
): TimelineSummary {
  const rows = timelineRows(feed);
  const dayRows = rows.filter((row) => now - row.createdAt <= DAY_MS);
  const deployed = new Set(
    dayRows
      .filter((row) => row.status === 'ready' || row.confirmedLiveAt !== null)
      .map((row) => `${laneOf(row.app).app}:${row.sha ?? row.id}`)
  );
  const failures = dayRows.filter((row) => row.status === 'error');
  const spans = (window: number) =>
    rows.flatMap((row) =>
      row.confirmedLiveAt !== null &&
      row.triggeredAt !== null &&
      now - row.confirmedLiveAt <= window
        ? [Math.max(0, row.confirmedLiveAt - row.triggeredAt)]
        : []
    );
  return {
    deploysDay: deployed.size,
    inFlight: lanes.filter((lane) => lane.inFlight).length,
    failuresDay: new Set(
      failures.map((row) => `${laneOf(row.app).app}:${row.sha ?? row.id}`)
    ).size,
    // Lanes whose newest outcome after what serves is a failure.
    failedApps: lanes
      .filter((lane) => lane.failed)
      .map((lane) => lane.app)
      .sort(),
    medianDayMs: median(spans(DAY_MS)),
    medianWeekMs: median(spans(WEEK_MS)),
  };
}

/** Parses untrusted query input; anything unknown is dropped. */
export function parseTimelineQuery(
  params: URLSearchParams
): DeploymentTimelineQuery {
  const text = (key: string, max = 100) => {
    const value = params.get(key)?.trim();
    return value && value.length <= max ? value : null;
  };
  const limit = Number(params.get('limit'));
  const statuses = (params.get('status') ?? '')
    .split(',')
    .filter((value): value is TimelineStatusFilter =>
      (TIMELINE_STATUS_FILTERS as readonly string[]).includes(value)
    );
  const cursor = text('cursor', 20);
  return {
    cursor: cursor && CURSOR.test(cursor) ? cursor : null,
    limit:
      Number.isInteger(limit) && limit > 0
        ? Math.min(limit, TIMELINE_PAGE_MAX)
        : TIMELINE_PAGE_DEFAULT,
    app: text('app'),
    status: [...new Set(statuses)],
    author: text('author'),
    q: text('q', MAX_QUERY),
  };
}

export function buildTimelinePage(
  feed: DeploymentFeed,
  query: DeploymentTimelineQuery,
  now: number
): DeploymentTimelinePage {
  const commits = timelineCommits(feed);
  const matched = commits.filter((commit) => matches(commit, query));
  const groups = hourGroups(matched);
  const after = query.cursor ? Number(CURSOR.exec(query.cursor)?.[1]) : null;
  const remaining =
    after === null
      ? groups
      : groups.filter((group) => group.at / HOUR_MS < after);
  const limit = query.limit ?? TIMELINE_PAGE_DEFAULT;
  const page = remaining.slice(0, limit);
  const lanes = timelineLanes(feed, now);
  return {
    generatedAt: feed.generatedAt,
    sources: feed.sources,
    sourceErrors: feed.sourceErrors,
    summary: timelineSummary(feed, lanes, now),
    lanes,
    groups: page,
    matched: matched.length,
    nextCursor: remaining.length > limit ? (page.at(-1)?.id ?? null) : null,
    retainedFrom: commits.length
      ? Math.min(...commits.map((commit) => commit.firstSeenAt))
      : null,
  };
}
