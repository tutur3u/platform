import { getInternalApiClient, type InternalApiClientOptions } from '../client';
import type {
  DeploymentAuthor,
  DeploymentFeed,
  DeploymentSource,
} from './deployment-feed';

// The deployments timeline: production commits newest first, each with where
// every app it reached stands, plus what each production lane serves, builds
// and waits on now. Built on the server from the same read-only feed.

/** Where one app stands with one commit. */
export const TIMELINE_APP_STATES = [
  /** A provider readback showed it serving 100%. */
  'live',
  /** Published, with no provider readback (or not yet at 100%). */
  'deployed',
  /** Uploaded and being promoted, or held at stage. */
  'promoting',
  'building',
  'queued',
  'waiting',
  'failed',
  /** Superseded, canceled or rolled back before it served. */
  'skipped',
] as const;
export type TimelineAppState = (typeof TIMELINE_APP_STATES)[number];

export const TIMELINE_STAGES = [
  'queued',
  'building',
  'uploading',
  'promoting',
  'live',
] as const;
export type TimelineStage = (typeof TIMELINE_STAGES)[number];

/** History filter values; each covers one or more app states. */
export const TIMELINE_STATUS_FILTERS = [
  'live',
  'in_flight',
  'queued',
  'waiting',
  'failed',
] as const;
export type TimelineStatusFilter = (typeof TIMELINE_STATUS_FILTERS)[number];

export interface TimelineAppStatus {
  /** Lane id; Web's families roll up into `web`. */
  app: string;
  /** The Worker or family behind a rolled-up lane, e.g. `web-dashboard`. */
  family: string | null;
  state: TimelineAppState;
  stage: TimelineStage | null;
  /** The feed row this status comes from. */
  deploymentId: string;
  source: DeploymentSource;
  triggeredAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  liveAt: number | null;
  /** Wait reason or failure reason, as recorded. */
  reason: string | null;
  /** Apps a waiting deployment is blocked by. */
  blockedBy: string[];
  logsUrl: string | null;
}

export interface TimelineCommit {
  sha: string;
  message: string | null;
  author: DeploymentAuthor | null;
  /** The earliest trigger seen for this commit on any app. */
  firstSeenAt: number;
  /** Worst state first. */
  apps: TimelineAppStatus[];
  /** Slowest app's trigger to live, once every app is live. */
  triggerToLiveMs: number | null;
}

export interface TimelineGroup {
  /** Opaque, stable within the retained history; doubles as the cursor. */
  id: string;
  kind: 'hour';
  at: number;
  commits: TimelineCommit[];
}

export interface TimelineLaneDeploy {
  sha: string | null;
  message: string | null;
  author: DeploymentAuthor | null;
  status: TimelineAppStatus;
}

export interface TimelineLane {
  app: string;
  /** Families rolled up into this lane (Web), else empty. */
  families: string[];
  live: TimelineLaneDeploy | null;
  inFlight: TimelineLaneDeploy | null;
  waiting: TimelineLaneDeploy | null;
  /** A failure newer than what serves. */
  failed: TimelineLaneDeploy | null;
  /** Trigger to confirmed live, median over the last day and week. */
  medianDayMs: number | null;
  medianWeekMs: number | null;
}

export interface TimelineSummary {
  deploysDay: number;
  inFlight: number;
  failuresDay: number;
  failedApps: string[];
  medianDayMs: number | null;
  medianWeekMs: number | null;
}

export interface DeploymentTimelinePage {
  generatedAt: string;
  sources: DeploymentFeed['sources'];
  sourceErrors: DeploymentFeed['sourceErrors'];
  summary: TimelineSummary;
  lanes: TimelineLane[];
  groups: TimelineGroup[];
  /** Commits matching the filters across every page. */
  matched: number;
  nextCursor: string | null;
  /** The earliest record the feed still holds. */
  retainedFrom: number | null;
}

export interface DeploymentTimelineQuery {
  cursor?: string | null;
  limit?: number;
  app?: string | null;
  status?: readonly TimelineStatusFilter[];
  author?: string | null;
  q?: string | null;
}

const base = '/api/v1/infrastructure/deployment-timeline';

export function getDeploymentTimeline(
  query: DeploymentTimelineQuery = {},
  options?: InternalApiClientOptions
) {
  const params: Record<string, string> = {};
  if (query.cursor) params.cursor = query.cursor;
  if (query.limit) params.limit = String(query.limit);
  if (query.app) params.app = query.app;
  if (query.status?.length) params.status = query.status.join(',');
  if (query.author) params.author = query.author;
  if (query.q) params.q = query.q;
  return getInternalApiClient(options).json<DeploymentTimelinePage>(base, {
    cache: 'no-store',
    query: params,
  });
}
